import { MAXIMUM_PAGE_ATTEMPTS } from './crawl-limits.js';
import { isNetworkError } from './network-error.js';
import type { SiteScanPageResult } from './site-types.js';
import { shortenAddress } from './url-rules.js';

export type PageAttempt =
  | { readonly kind: 'checked'; readonly result: SiteScanPageResult }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'interrupted' };

type Settled =
  | { readonly kind: 'returned'; readonly value: SiteScanPageResult }
  | { readonly kind: 'thrown'; readonly error: unknown }
  | { readonly kind: 'interrupted' };

// Runs one page check, but gives up at once when the user presses Ctrl+C. The check itself gets the
// signal too, so it can stop its browser.
function checkOnceUnlessAborted(
  url: string,
  scanOne: (url: string, signal: AbortSignal) => Promise<SiteScanPageResult>,
  signal: AbortSignal,
): Promise<Settled> {
  return new Promise<Settled>((resolve) => {
    // An abort that came before the check would never fire the listener below.
    if (signal.aborted) {
      resolve({ kind: 'interrupted' });
      return;
    }
    // The listener is removed when the check ends, so a long crawl does not pile up listeners.
    const onAbort = (): void => resolve({ kind: 'interrupted' });
    signal.addEventListener('abort', onAbort, { once: true });
    // Promise.resolve().then() turns a synchronous throw of scanOne into a rejection.
    Promise.resolve()
      .then(() => scanOne(url, signal))
      .then(
        (value) => resolve({ kind: 'returned', value }),
        (error: unknown) => resolve({ kind: 'thrown', error }),
      )
      .finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : '';
  return message === '' ? 'the page check failed without a message' : shortenAddress(message);
}

// Checks one page. A network error gets one more try, because it is often a short hiccup. Any other
// error is final: the page is recorded as failed with its reason.
export async function attemptPage(
  url: string,
  scanOne: (url: string, signal: AbortSignal) => Promise<SiteScanPageResult>,
  signal: AbortSignal,
): Promise<PageAttempt> {
  for (let attemptNumber = 1; ; attemptNumber++) {
    const outcome = await checkOnceUnlessAborted(url, scanOne, signal);
    if (outcome.kind === 'interrupted') {
      return { kind: 'interrupted' };
    }
    if (outcome.kind === 'returned') {
      return { kind: 'checked', result: outcome.value };
    }
    const canTryAgain = attemptNumber < MAXIMUM_PAGE_ATTEMPTS && isNetworkError(outcome.error);
    if (!canTryAgain) {
      return { kind: 'failed', reason: describeError(outcome.error) };
    }
  }
}
