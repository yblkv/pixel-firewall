import type { Box } from '../core/finding.js';

// Two boxes that overlap or touch are one area. The pixel check reports photos and busy patterns, and
// one photo can be reported in several pieces; the reader should see one area per photo.
function overlapsOrTouches(first: Box, second: Box): boolean {
  return (
    first.x <= second.x + second.width &&
    second.x <= first.x + first.width &&
    first.y <= second.y + second.height &&
    second.y <= first.y + first.height
  );
}

// The smallest box that holds both boxes.
function unionOf(first: Box, second: Box): Box {
  const left = Math.min(first.x, second.x);
  const top = Math.min(first.y, second.y);
  const right = Math.max(first.x + first.width, second.x + second.width);
  const bottom = Math.max(first.y + first.height, second.y + second.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Joins overlapping or touching boxes until no two of them touch. A merged box can reach an earlier
// box that it did not touch before, so the pass is repeated until nothing changes.
export function mergeTextureAreas(areas: readonly Box[]): Box[] {
  let boxes = [...areas];
  let isChanged = true;
  while (isChanged) {
    isChanged = false;
    const merged: Box[] = [];
    for (const box of boxes) {
      const index = merged.findIndex((other) => overlapsOrTouches(other, box));
      if (index === -1) {
        merged.push(box);
      } else {
        merged[index] = unionOf(merged[index] ?? box, box);
        isChanged = true;
      }
    }
    boxes = merged;
  }
  return boxes;
}
