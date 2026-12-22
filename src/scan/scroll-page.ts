import type { BrowserContext, Page } from 'playwright-core';
import { RENDER_PAUSE_MILLISECONDS, SCROLL_PAUSE_MILLISECONDS } from './constants.js';
import { type IsolatedWorld, withIsolatedWorld } from './isolated-world.js';
import { readScrolling, scrollToAndRead } from './scroll-reading.js';
import { MAXIMUM_CHECKED_HEIGHT } from './strips.js';
import type { TimeLimit } from './time-limit.js';
import { waitMilliseconds } from './wait.js';

// Scrolls down one window at a time, with a short pause after each step, so that a page which loads
// more content on scroll shows it. Stops when the bottom is reached and the page has stopped growing.
// Stops too when the page is taller than the checked height: reading further would not be checked.
async function scrollDownToBottom(world: IsolatedWorld, limit: TimeLimit): Promise<void> {
  let previousHeight = -1;
  let targetTop = 0;
  for (;;) {
    await limit.race(scrollToAndRead(world, targetTop));
    await limit.race(waitMilliseconds(SCROLL_PAUSE_MILLISECONDS));
    const reading = await limit.race(readScrolling(world));
    if (reading.scrollHeight > MAXIMUM_CHECKED_HEIGHT) {
      return;
    }
    const isAtBottom = reading.scrollY + reading.viewportHeight >= reading.scrollHeight - 1;
    // The page did not go where it was asked to (its own script pulled it back). Asking again would not
    // move it, so the crawl of the page stops here; the capture then takes the rest the slow way.
    if (!isAtBottom && reading.scrollY < targetTop) {
      return;
    }
    if (isAtBottom && reading.scrollHeight === previousHeight) {
      return;
    }
    previousHeight = reading.scrollHeight;
    targetTop = reading.scrollY + reading.viewportHeight;
  }
}

// Scrolls the whole page once, then goes back to the top, so the DOM scan and the screenshot start from
// the same place as they would without scrolling. Nothing is clicked and no form is touched.
export async function scrollThroughPage(
  context: BrowserContext,
  page: Page,
  limit: TimeLimit,
): Promise<void> {
  await withIsolatedWorld(context, page, async (world) => {
    await scrollDownToBottom(world, limit);
    await limit.race(scrollToAndRead(world, 0));
    await limit.race(waitMilliseconds(RENDER_PAUSE_MILLISECONDS));
  });
}
