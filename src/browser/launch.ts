import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { type Browser, chromium } from 'playwright-core';
import { settleWithin } from './settle-within.js';

// Installed browsers are tried first, in this order. The last attempt uses the browser that
// Playwright would download itself (`npx playwright-core install chromium`).
const LAUNCH_ATTEMPTS: readonly (string | undefined)[] = ['chrome', 'msedge', undefined];
// A normal close takes well under a second. Longer than this, the browser is stuck and is killed.
const BROWSER_CLOSE_MILLISECONDS = 2_000;
// Chrome shows its command line in the process table. This argument is added to every browser that this
// module starts, with a random value per browser. It tells our browser apart from the other Chrome processes
// of the machine and from the other child processes of the program that uses this module.
const BROWSER_MARKER_PREFIX = '--pixel-firewall-id=';
// Playwright's messages for a browser that is not installed. Any other launch error means the browser is
// installed but did not start.
const NOT_INSTALLED_PATTERN = /Chromium distribution '[^']*' is not found|Executable doesn't exist/;

// The marker of every browser that launchBrowser returned. The closing needs it, and a browser that was not
// started here has no marker, so it is never closed or killed by this module.
const markerByBrowser = new WeakMap<Browser, string>();

// Starts a headless browser that the caller must close with closeBrowser. Only the browser started here is
// ours to close: other Chrome processes on the machine are never touched.
export async function launchBrowser(): Promise<Browser> {
  const marker = `${BROWSER_MARKER_PREFIX}${randomUUID()}`;
  const failures: unknown[] = [];
  for (const channel of LAUNCH_ATTEMPTS) {
    try {
      // handleSIGINT: false. Playwright's own Ctrl+C handler closes the browser and exits with code 130
      // before the report is printed. The CLI handles Ctrl+C itself, so Playwright's handler is off.
      const browser = await chromium.launch({
        headless: true,
        handleSIGINT: false,
        args: [marker],
        ...(channel === undefined ? {} : { channel }),
      });
      markerByBrowser.set(browser, marker);
      return browser;
    } catch (error) {
      failures.push(error);
    }
  }
  throw launchFailure(failures);
}

// Builds the error for a launch that failed in every attempt. A browser that is installed but did not start
// is named as such, with the first line of its own message, because that line is the real cause. The advice
// to install a browser is given only when no browser was found at all.
function launchFailure(failures: readonly unknown[]): Error {
  const cause = new AggregateError(failures, 'Every browser launch attempt failed');
  const messages = failures.map((failure) =>
    failure instanceof Error ? failure.message : String(failure),
  );
  const startFailure = messages.find((message) => !NOT_INSTALLED_PATTERN.test(message));
  if (startFailure === undefined) {
    return new Error(
      'Could not find a browser. Install Google Chrome, or run "npx playwright-core install chromium".',
      { cause },
    );
  }
  const firstLine = startFailure.split('\n')[0] ?? startFailure;
  return new Error(`A browser is installed but did not start: ${firstLine}`, { cause });
}

// One process from the process table: its id, its parent's id and its command line.
interface ProcessEntry {
  readonly processId: number;
  readonly parentId: number;
  readonly command: string;
}

// A line of `ps -o pid=,ppid=,command=`: the two numbers, then the rest of the line is the command.
const PROCESS_LINE_PATTERN = /^\s*(\d+)\s+(\d+)\s+(.*)$/;

function readProcessTable(): Promise<ProcessEntry[]> {
  return new Promise((resolve, reject) => {
    execFile(
      'ps',
      ['-A', '-o', 'pid=,ppid=,command='],
      { maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(parseProcessTable(stdout));
      },
    );
  });
}

function parseProcessTable(stdout: string): ProcessEntry[] {
  const entries: ProcessEntry[] = [];
  for (const line of stdout.split('\n')) {
    const match = PROCESS_LINE_PATTERN.exec(line);
    if (match === null) {
      continue;
    }
    entries.push({
      processId: Number(match[1]),
      parentId: Number(match[2]),
      command: match[3] ?? '',
    });
  }
  return entries;
}

// The ids of all processes below the given one, children first. Each process is listed once its parent is
// listed, so the order is the order of the tree walk.
function descendantIdsOf(entries: readonly ProcessEntry[], rootId: number): number[] {
  const childrenByParent = new Map<number, number[]>();
  for (const entry of entries) {
    childrenByParent.set(entry.parentId, [
      ...(childrenByParent.get(entry.parentId) ?? []),
      entry.processId,
    ]);
  }
  const found: number[] = [];
  const parentsToVisit = [rootId];
  for (let index = 0; index < parentsToVisit.length; index++) {
    const parentId = parentsToVisit[index];
    for (const childId of childrenByParent.get(parentId ?? -1) ?? []) {
      found.push(childId);
      parentsToVisit.push(childId);
    }
  }
  return found;
}

// The ids of the browser processes below this program: each process whose command matches, and everything
// below it. Chrome starts its helper processes below the main process, and the helpers do not all repeat
// the marker, so the whole subtree is needed. A process of another program is never below a browser of this
// program, because the marker is unique to each launch.
function browserTreeIds(
  entries: readonly ProcessEntry[],
  isBrowserCommand: (command: string) => boolean,
): number[] {
  const belowThisProgram = new Set(descendantIdsOf(entries, process.pid));
  const rootIds = entries
    .filter((entry) => belowThisProgram.has(entry.processId) && isBrowserCommand(entry.command))
    .map((entry) => entry.processId);
  const treeIds = rootIds.flatMap((rootId) => [rootId, ...descendantIdsOf(entries, rootId)]);
  return [...new Set(treeIds)];
}

// Kills one browser started by launchBrowser and its helper processes. Nothing else is killed. A process that
// already ended is skipped without an error.
async function killBrowserTree(marker: string): Promise<void> {
  // ps can fail on a machine without it. Then nothing can be told apart from other programs' processes, so
  // nothing is killed; the check still ends.
  const entries = await readProcessTable().catch(() => []);
  for (const processId of browserTreeIds(entries, (command) => command.includes(marker))) {
    try {
      process.kill(processId, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
}

// The ids of the browser processes of this program that are still running, with their helpers. Tests use it
// to check that no Chrome is left behind.
export async function runningBrowserProcessIds(): Promise<number[]> {
  const entries = await readProcessTable();
  return browserTreeIds(entries, (command) => command.includes(BROWSER_MARKER_PREFIX));
}

// Closes a browser started by launchBrowser. The close is waited for only a short time. A browser that does
// not close in time is killed, together with its helper processes. Other processes of this program are not
// touched, even when they are children of this program.
export async function closeBrowser(browser: Browser): Promise<void> {
  await settleWithin(browser.close(), BROWSER_CLOSE_MILLISECONDS);
  // Also after a close that reported success: a Chrome that ignored the close keeps its pipes open, and that
  // keeps this program alive. After a clean close there is nothing left to kill.
  const marker = markerByBrowser.get(browser);
  if (marker !== undefined) {
    await killBrowserTree(marker);
  }
}
