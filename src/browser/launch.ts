import { execFile } from 'node:child_process';
import { type Browser, chromium } from 'playwright-core';
import { settleWithin } from './settle-within.js';

// Installed browsers are tried first, in this order. The last attempt uses the browser that
// Playwright would download itself (`npx playwright-core install chromium`).
const LAUNCH_ATTEMPTS: readonly (string | undefined)[] = ['chrome', 'msedge', undefined];
// A normal close takes well under a second. Longer than this, the browser is stuck and is killed.
const BROWSER_CLOSE_MILLISECONDS = 2_000;

// Starts a headless browser that the caller must close with closeBrowser. Only the browser started here is
// ours to close: other Chrome processes on the machine are never touched.
export async function launchBrowser(): Promise<Browser> {
  const failures: unknown[] = [];
  for (const channel of LAUNCH_ATTEMPTS) {
    try {
      // handleSIGINT: false. Playwright's own Ctrl+C handler closes the browser and exits with code 130
      // before the report is printed. The CLI handles Ctrl+C itself, so Playwright's handler is off.
      return await chromium.launch(
        channel === undefined
          ? { headless: true, handleSIGINT: false }
          : { headless: true, channel, handleSIGINT: false },
      );
    } catch (error) {
      failures.push(error);
    }
  }
  throw new Error(
    'Could not start a browser. Install Google Chrome, or run "npx playwright-core install chromium".',
    { cause: new AggregateError(failures, 'Every browser launch attempt failed') },
  );
}

// Reads the process table. It also returns the id of the ps process itself: ps is a child of this program
// while it runs, so it lists itself, and the caller must skip it.
function readProcessTable(): Promise<{ stdout: string; psProcessId: number | undefined }> {
  return new Promise((resolve, reject) => {
    const psChild = execFile('ps', ['-A', '-o', 'pid=,ppid='], (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }
      resolve({ stdout, psProcessId: psChild.pid });
    });
  });
}

// The ids of all processes below the given one, children first. The browser is started by this program, so
// its processes and their helpers are all below this program's process in the process tree.
export async function descendantProcessIds(rootProcessId: number): Promise<number[]> {
  const { stdout, psProcessId } = await readProcessTable();
  const childrenByParent = new Map<number, number[]>();
  for (const line of stdout.split('\n')) {
    const columns = line.trim().split(/\s+/);
    if (columns.length !== 2) {
      continue;
    }
    const processId = Number(columns[0]);
    const parentId = Number(columns[1]);
    childrenByParent.set(parentId, [...(childrenByParent.get(parentId) ?? []), processId]);
  }
  const found: number[] = [];
  const parentsToVisit = [rootProcessId];
  for (let index = 0; index < parentsToVisit.length; index++) {
    const parentId = parentsToVisit[index];
    for (const childId of childrenByParent.get(parentId ?? -1) ?? []) {
      if (childId === psProcessId) {
        continue;
      }
      found.push(childId);
      parentsToVisit.push(childId);
    }
  }
  return found;
}

// Kills the processes started by this program. A process that already ended is skipped without an error.
async function killOwnChildProcesses(): Promise<void> {
  // ps can fail on a machine without it; then nothing can be found, and the check still ends.
  const childIds = await descendantProcessIds(process.pid).catch(() => []);
  for (const childId of childIds) {
    try {
      process.kill(childId, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
}

// Closes a browser started by launchBrowser. The close is waited for only a short time. A browser that does
// not close in time is killed, together with the other processes of this program, so no Chrome is left.
export async function closeBrowser(browser: Browser): Promise<void> {
  await settleWithin(browser.close(), BROWSER_CLOSE_MILLISECONDS);
  // Also after a close that reported success: a Chrome that ignored the close keeps its pipes open, and that
  // keeps this program alive. After a clean close there is nothing left to kill.
  await killOwnChildProcesses();
}
