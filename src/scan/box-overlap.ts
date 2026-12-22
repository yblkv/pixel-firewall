import type { Box } from '../core/finding.js';

// True when two boxes share at least one pixel. Boxes that only touch at an edge do not overlap, so a
// neighbouring text is not mistaken for the same place.
export function boxesOverlap(first: Box, second: Box): boolean {
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
}
