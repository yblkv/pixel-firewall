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
