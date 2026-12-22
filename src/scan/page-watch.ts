import type { BrowserContext, Page } from 'playwright-core';
import { CLEANUP_MILLISECONDS, settleWithin } from '../browser/settle-within.js';

// Tells whether the page became another document after the check started. A new document is a navigation
// to another address, a reload, or a redirect of the page itself (meta refresh or location). A change of
// the #fragment or a history.pushState on the same document is not a new document and is not reported.
export interface PageWatch {
  // Only navigations after the first load count. The navigation to the checked address is expected.
  startWatching(): void;
  hasChanged(): boolean;
  stop(): Promise<void>;
}

export async function watchPageNavigation(context: BrowserContext, page: Page): Promise<PageWatch> {
  const session = await context.newCDPSession(page);
  let isWatching = false;
  let hasNavigated = false;
  // The event is about a frame. Only the main frame has no parent; a frame inside the page is ignored.
  session.on('Page.frameNavigated', (event: unknown) => {
    if (!isWatching || typeof event !== 'object' || event === null || !('frame' in event)) {
      return;
    }
    const frame: unknown = event.frame;
    if (typeof frame === 'object' && frame !== null && !('parentId' in frame)) {
      hasNavigated = true;
    }
  });
  await session.send('Page.enable');
  return {
    startWatching: () => {
      isWatching = true;
    },
    hasChanged: () => hasNavigated,
    stop: () => settleWithin(session.detach(), CLEANUP_MILLISECONDS).then(() => undefined),
  };
}
