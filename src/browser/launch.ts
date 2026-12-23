import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { type Browser, chromium } from 'playwright-core';
import { CLEANUP_MILLISECONDS, settleWithin } from './settle-within.js';

// Installed browsers are tried first, in this order. The last attempt uses the browser that
// Playwright would download itself (`npx playwright-core install chromium`).
const LAUNCH_ATTEMPTS: readonly (string | undefined)[] = ['chrome', 'msedge', undefined];
// A browser that is installed but dies while it starts is tried again on the same channel. Under load Chrome
// sometimes dies at start, and a second try with a new marker usually works.
const START_ATTEMPTS_PER_CHANNEL = 2;
// A normal close takes well under a second. Longer than this, the browser is stuck and is killed.
const BROWSER_CLOSE_MILLISECONDS = 2_000;
// How long a stopped launch may take to end. Its browser is killed again and again within this time.
const STOP_LAUNCH_MILLISECONDS = CLEANUP_MILLISECONDS;
// The pause between two kills of a stopped launch. Chrome can start a process after an earlier kill.
const STOP_RETRY_MILLISECONDS = 100;
// Chrome shows its command line in the process table. This argument is added to every browser that this
// module starts, with a random value per browser. It tells our browser apart from the other Chrome processes
// of the machine and from the other child processes of the program that uses this module.
export const BROWSER_MARKER_PREFIX = '--pixel-firewall-id=';
// Playwright's messages for a browser that is not installed. Any other launch error means the browser is
// installed but did not start.
const NOT_INSTALLED_PATTERN = /Chromium distribution '[^']*' is not found|Executable doesn't exist/;

// The marker of every browser that launchBrowser returned. The closing needs it, and a browser that was not
// started here has no marker, so it is never closed or killed by this module.
const markerByBrowser = new WeakMap<Browser, string>();

// The outcome of one launch attempt. It never rejects, so it can be waited for again after the attempt was
// given up on.
type LaunchResult = { readonly browser: Browser } | { readonly error: unknown };

// Starts a headless browser that the caller must close with closeBrowser. Only the browser started here is
// ours to close: other Chrome processes on the machine are never touched. When the signal is aborted before
// the browser is ready, the start is stopped and its processes are killed, and the promise rejects with the
// signal's reason. A caller that gives up on the start must therefore abort the signal and wait for this.
export async function launchBrowser(
  signal: AbortSignal = new AbortController().signal,
): Promise<Browser> {
  const failures: unknown[] = [];
  for (const channel of LAUNCH_ATTEMPTS) {
    for (let attempt = 1; attempt <= START_ATTEMPTS_PER_CHANNEL; attempt++) {
      try {
        return await startBrowserOnce(channel, signal);
      } catch (error) {
        if (signal.aborted) {
          throw signal.reason;
        }
        failures.push(error);
        // A browser that is not installed is not installed on a second try either.
        if (isNotInstalledError(error)) {
          break;
        }
      }
    }
  }
  throw launchFailure(failures);
}

// One launch attempt on one channel. The browser gets a new marker, so its processes can be found and killed.
// A failed attempt kills its own leftovers before its error is thrown.
async function startBrowserOnce(
  channel: string | undefined,
  signal: AbortSignal,
): Promise<Browser> {
  signal.throwIfAborted();
  const marker = `${BROWSER_MARKER_PREFIX}${randomUUID()}`;
  const launched: Promise<LaunchResult> = chromium
    .launch({
      headless: true,
      // handleSIGINT: false. Playwright's own Ctrl+C handler closes the browser and exits with code 130
      // before the report is printed. The CLI handles Ctrl+C itself, so Playwright's handler is off.
      handleSIGINT: false,
      args: [marker],
      ...(channel === undefined ? {} : { channel }),
    })
    .then(
      (browser): LaunchResult => {
        markerByBrowser.set(browser, marker);
        return { browser };
      },
      (error: unknown): LaunchResult => ({ error }),
    );
  await Promise.race([launched, waitUntilAborted(signal)]);
  if (signal.aborted) {
    await stopLaunch(launched, marker);
    throw signal.reason;
  }
  const result = await launched;
  if ('error' in result) {
    await killBrowserTree(marker);
    throw result.error;
  }
  return result.browser;
}

// Resolves when the signal is aborted, at once when it already is.
function waitUntilAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

// Stops a launch whose signal was aborted. The browser's processes are killed by the marker again and again,
// until the launch ends or the time is up. A browser that started anyway is closed. The wait is short, so the
// check still ends soon after its time limit.
async function stopLaunch(launched: Promise<LaunchResult>, marker: string): Promise<void> {
  const deadline = Date.now() + STOP_LAUNCH_MILLISECONDS;
  let result: LaunchResult | undefined;
  while (result === undefined && Date.now() < deadline) {
    await killBrowserTree(marker);
    result = await Promise.race([launched, pause(STOP_RETRY_MILLISECONDS)]);
  }
  if (result !== undefined && 'browser' in result) {
    await closeBrowser(result.browser);
  }
}

function pause(milliseconds: number): Promise<undefined> {
  return new Promise((resolve) => setTimeout(() => resolve(undefined), milliseconds));
}

// True when the error says that the browser is not installed. A second try would fail the same way.
function isNotInstalledError(error: unknown): boolean {
  return NOT_INSTALLED_PATTERN.test(errorMessage(error));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Builds the error for a launch that failed in every attempt. A browser that is installed but did not start
// is named as such, with the first line of its own message, because that line is the real cause. The advice
// to install a browser is given only when no browser was found at all.
function launchFailure(failures: readonly unknown[]): Error {
  const cause = new AggregateError(failures, 'Every browser launch attempt failed');
  const startFailure = failures.find((failure) => !isNotInstalledError(failure));
  if (startFailure === undefined) {
    return new Error(
      'Could not find a browser. Install Google Chrome, or run "npx playwright-core install chromium".',
      { cause },
    );
  }
  const startMessage = errorMessage(startFailure);
  const firstLine = startMessage.split('\n')[0] ?? startMessage;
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

// Kills every browser that this program started, with their helper processes. Used on Ctrl+C, where the normal
// close of each browser is not reached. Other processes are not touched. A failed process table read kills nothing.
export async function killAllBrowsers(): Promise<void> {
  const processIds = await runningBrowserProcessIds().catch(() => []);
  for (const processId of processIds) {
    try {
      process.kill(processId, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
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
