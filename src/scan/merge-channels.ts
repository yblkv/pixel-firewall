import type { Box, Finding } from '../core/finding.js';
import type { Decision } from '../core/policy.js';
import type { ReviewedFinding } from '../pixels/types.js';
import type { ScanFinding } from './scan-types.js';

// A pixel text is the same text as a DOM text when at least this share of its box lies inside the DOM
// box. The boxes are never exactly equal: the OCR box and the DOM box differ by a few pixels.
const SAME_PLACE_SHARE = 0.5;

// The merged list is built in place, so a finding is changed before it is frozen into ScanFinding.
interface MutableScanFinding {
  finding: Finding;
  decision: Decision;
  isSeenOnScreenshot: boolean;
}

function overlapArea(first: Box, second: Box): number {
  const overlapWidth =
    Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
  const overlapHeight =
    Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y);
  return Math.max(0, overlapWidth) * Math.max(0, overlapHeight);
}

function isSamePlace(pixelBox: Box, domBox: Box): boolean {
  const pixelArea = pixelBox.width * pixelBox.height;
  // An empty box cannot be inside anything in a meaningful way, so it never matches.
  return pixelArea > 0 && overlapArea(pixelBox, domBox) >= SAME_PLACE_SHARE * pixelArea;
}

// Joins the DOM findings and the pixel findings of one page. A pixel finding that sits on a DOM
// low-contrast finding is the same text seen twice, so it is not listed again: the DOM finding is
// marked as seen on the screenshot instead. When the pixel check blocks the text, the DOM finding
// is blocked too, because the text was found on the picture a person looks at.
export function mergeChannels(
  domFindings: readonly ReviewedFinding[],
  pixelFindings: readonly ReviewedFinding[],
): ScanFinding[] {
  const merged: MutableScanFinding[] = domFindings.map((entry) => ({
    finding: entry.finding,
    decision: entry.decision,
    isSeenOnScreenshot: false,
  }));
  const pixelOnly: MutableScanFinding[] = [];

  for (const pixelEntry of pixelFindings) {
    const pixelBox = pixelEntry.finding.box;
    const samePlaceEntry =
      pixelBox === null
        ? undefined
        : merged.find(
            (entry) =>
              entry.finding.rule === 'low-contrast' &&
              entry.finding.box !== null &&
              isSamePlace(pixelBox, entry.finding.box),
          );

    if (samePlaceEntry === undefined) {
      pixelOnly.push({
        finding: pixelEntry.finding,
        decision: pixelEntry.decision,
        isSeenOnScreenshot: true,
      });
      continue;
    }

    samePlaceEntry.isSeenOnScreenshot = true;
    if (pixelEntry.decision.action === 'block' && samePlaceEntry.decision.action === 'report') {
      samePlaceEntry.decision = { action: 'block', reason: 'hidden-in-pixels' };
    }
  }

  return [...merged, ...pixelOnly];
}
