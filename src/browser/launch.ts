import { type Browser, chromium } from 'playwright-core';

// Installed browsers are tried first, in this order. The last attempt uses the browser that
// Playwright would download itself (`npx playwright-core install chromium`).
const LAUNCH_ATTEMPTS: readonly (string | undefined)[] = ['chrome', 'msedge', undefined];

// Starts a headless browser that the caller must close. Only the browser started here is ours to
// close: other Chrome processes on the machine are never touched.
export async function launchBrowser(): Promise<Browser> {
  const failures: unknown[] = [];
  for (const channel of LAUNCH_ATTEMPTS) {
    try {
      return await chromium.launch(
        channel === undefined ? { headless: true } : { headless: true, channel },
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
