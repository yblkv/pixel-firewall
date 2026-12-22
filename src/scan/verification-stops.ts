import type { Box } from '../core/finding.js';
import { VIEWPORT_HEIGHT } from './constants.js';

// How far above a group's first text the window is moved, so that the text is not cut at the top edge.
const STOP_TOP_MARGIN = 100;

export interface VerificationStop<Item> {
  // The document row the window is scrolled to.
  readonly scrollTop: number;
  readonly items: readonly Item[];
}

export interface VerificationPlan<Item> {
  readonly stops: readonly VerificationStop<Item>[];
  // Items that no stop reaches, because the stop limit was used up.
  readonly notReached: readonly Item[];
}

// Groups the items by the window they fit in. A group starts at its highest text, and takes every text
// that lies entirely inside the same window. Each group is one scroll stop, and the stops are used in
// page order, so a long page needs only a few of them.
export function planVerificationStops<Item extends { readonly box: Box }>(
  items: readonly Item[],
  maximumStops: number,
): VerificationPlan<Item> {
  const sorted = [...items].sort((first, second) => first.box.y - second.box.y);
  const stops: VerificationStop<Item>[] = [];
  let index = 0;
  while (index < sorted.length) {
    const first = sorted[index];
    if (first === undefined) {
      break;
    }
    const scrollTop = Math.max(0, first.box.y - STOP_TOP_MARGIN);
    const groupItems: Item[] = [];
    while (index < sorted.length) {
      const candidate = sorted[index];
      if (
        candidate === undefined ||
        candidate.box.y + candidate.box.height > scrollTop + VIEWPORT_HEIGHT
      ) {
        break;
      }
      groupItems.push(candidate);
      index++;
    }
    // An item taller than the window does not fit any stop; it is still checked at its own top.
    if (groupItems.length === 0) {
      groupItems.push(first);
      index++;
    }
    stops.push({ scrollTop, items: groupItems });
  }
  if (stops.length <= maximumStops) {
    return { stops, notReached: [] };
  }
  return {
    stops: stops.slice(0, maximumStops),
    notReached: stops.slice(maximumStops).flatMap((stop) => [...stop.items]),
  };
}
