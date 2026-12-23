import type { Browser } from 'playwright-core';
import { runningBrowserProcessIds } from '../../src/browser/launch.js';

// A process killed with SIGKILL is still listed by ps for a few milliseconds. The check therefore waits for
// the browser processes to disappear, for a few seconds at most, and returns the ones that are still there.
const WAIT_LIMIT_MILLISECONDS = 3_000;
const POLL_MILLISECONDS = 100;

export async function waitForNoBrowserProcess(): Promise<number[]> {
  const deadline = Date.now() + WAIT_LIMIT_MILLISECONDS;
  let remaining = await runningBrowserProcessIds();
  while (remaining.length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MILLISECONDS));
    remaining = await runningBrowserProcessIds();
  }
  return remaining;
}

// True when every browser reports that it is disconnected. A browser learns that its process is gone through its
// pipe, a moment after the process died; on a loaded machine that moment is longer. The check waits for the reports,
// with the same few-seconds limit as the process check, and then says whether they all came.
export async function waitForAllDisconnected(browsers: readonly Browser[]): Promise<boolean> {
  const deadline = Date.now() + WAIT_LIMIT_MILLISECONDS;
  while (browsers.some((browser) => browser.isConnected()) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MILLISECONDS));
  }
  return browsers.every((browser) => !browser.isConnected());
}
