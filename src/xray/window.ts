import type { Box } from '../core/finding.js';
import { VIEWPORT_HEIGHT } from '../scan/constants.js';

// The part of the page that the X-ray shows, in document coordinates.
export interface WindowChoice {
  readonly top: number;
  readonly height: number;
}

function clampNumber(value: number, lowest: number, highest: number): number {
  return Math.min(highest, Math.max(lowest, value));
}

// Picks the window of the page with the most blocked findings in it. A window that starts at a box's
// top edge shows that box at the top, so only those tops are tried, plus the top of the page.
export function chooseWindow(blockedBoxes: readonly Box[], pageHeight: number): WindowChoice {
  const height = Math.min(VIEWPORT_HEIGHT, pageHeight);
  const lowestTop = Math.max(0, pageHeight - height);
  const candidateTops = new Set<number>([0]);
  for (const box of blockedBoxes) {
    candidateTops.add(clampNumber(box.y, 0, lowestTop));
  }

  let bestTop = 0;
  let bestCount = -1;
  // Sorted, so that on a tie the window higher on the page wins.
  for (const top of [...candidateTops].sort((first, second) => first - second)) {
    const count = blockedBoxes.filter(
      (box) => box.y < top + height && box.y + box.height > top,
    ).length;
    if (count > bestCount) {
      bestCount = count;
      bestTop = top;
    }
  }
  return { top: bestTop, height };
}
