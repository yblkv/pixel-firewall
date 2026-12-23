import type { BrowserContext, Page } from 'playwright-core';
import type { Box, HiddenTextRule } from '../core/finding.js';
import { PixelCheckError } from '../dom/paint/resolve-pending.js';
import { type NearScanResult, scanDomNear } from '../dom/scan-dom.js';
import type { ReviewedFinding } from '../pixels/types.js';
import { isConfirmedVisible } from './confirm-visible.js';
import { withIsolatedWorld } from './isolated-world.js';
import { isSameReading, readScrolling, scrollToAndRead } from './scroll-reading.js';
import type { TimeLimit } from './time-limit.js';
import { planVerificationStops } from './verification-stops.js';
import { waitMilliseconds } from './wait.js';

// Most scroll stops one check may make. A long page with many hidden texts keeps the rest blocked.
export const MAXIMUM_VERIFICATION_STOPS = 15;
// A fade-in or a slide-in needs well under this to finish. The pause is long enough for the page to show
// what it shows on scroll, and short enough for a page with many stops to finish within the time limit.
export const VERIFICATION_PAUSE_MILLISECONDS = 700;

// Rules that a page can use for an animation: text that is faded, small or clipped while it is not yet on
// screen. Off-screen and invisible-character findings are never an animation, so they are not checked.
const SCROLL_CHECKED_RULES: ReadonlySet<HiddenTextRule> = new Set<HiddenTextRule>([
  'transparent',
  'low-contrast',
  'clipped',
  'tiny-font',
]);

// The check of the texts over the given places, after a scroll. A picture that fails here confirms nothing at this
// stop, and the blocks stay. Only a failure of the check itself is caught: other errors end the scan as before.
async function rescanPlaces(page: Page, boxes: readonly Box[]): Promise<NearScanResult | null> {
  try {
    return await scanDomNear(page, boxes);
  } catch (error) {
    if (error instanceof PixelCheckError) {
      return null;
    }
    throw error;
  }
}

export interface VerificationResult {
  readonly findings: readonly ReviewedFinding[];
  // Blocked texts that were not checked, because the stops or the time were not enough.
  readonly unverifiedCount: number;
}

// A text that is hidden only until the page is scrolled to it (an animation, a lazy block) is not hidden
// for the reader. Each group of blocked texts is scrolled into view, the page gets a pause, and the page is
// scanned again. A finding is removed only when the scan positively sees its text on the screen there.
// Commands are never removed: a command that is visible to the reader while the page scrolls is rare on an
// honest site, and the cost of missing one is high, so their block stays.
export async function verifyBlockedDomFindings(
  context: BrowserContext,
  page: Page,
  findings: readonly ReviewedFinding[],
  limit: TimeLimit,
): Promise<VerificationResult> {
  // Only findings with a place on the page can be scrolled to.
  const candidates = findings.flatMap((entry) =>
    entry.decision.action === 'block' &&
    entry.decision.reason !== 'instruction-like' &&
    entry.finding.box !== null &&
    SCROLL_CHECKED_RULES.has(entry.finding.rule)
      ? [{ entry, box: entry.finding.box }]
      : [],
  );
  if (candidates.length === 0) {
    return { findings, unverifiedCount: 0 };
  }
  const plan = planVerificationStops(candidates, MAXIMUM_VERIFICATION_STOPS);

  const confirmedVisible = new Set<ReviewedFinding>();
  await withIsolatedWorld(context, page, async (world) => {
    for (const stop of plan.stops) {
      await limit.race(scrollToAndRead(world, stop.scrollTop));
      await limit.race(waitMilliseconds(VERIFICATION_PAUSE_MILLISECONDS));
      // The window is read on both sides of the scan. The scan is asynchronous, so a page that scrolls back
      // during it would otherwise confirm a text at a place it is not on screen at. Only a scan with the same
      // window before and after counts.
      const windowBeforeScan = await limit.race(readScrolling(world));
      const rescan = await limit.race(
        rescanPlaces(
          page,
          stop.items.map((item) => item.box),
        ),
      );
      const windowAfterScan = await limit.race(readScrolling(world));
      if (rescan === null || !isSameReading(windowBeforeScan, windowAfterScan)) {
        continue;
      }
      for (const item of stop.items) {
        if (
          isConfirmedVisible(
            { text: item.entry.finding.text, box: item.box },
            rescan,
            windowAfterScan,
          )
        ) {
          confirmedVisible.add(item.entry);
        }
      }
    }
    // The page goes back to the top, as the rest of the check expects.
    await limit.race(scrollToAndRead(world, 0));
  });

  return {
    findings: findings.filter((entry) => !confirmedVisible.has(entry)),
    unverifiedCount: plan.notReached.length,
  };
}
