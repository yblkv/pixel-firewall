import type { Rect } from './rgb-image.js';
import { rectsOverlap } from './rgb-image.js';

// Areas that balanced mode paints for one blocked finding. The finding's own box is not enough: OCR
// reads only the words it recognises, so faint pixels between recognised words of the same line
// stay behind, and a second scan finds them. Every weak region the box touches therefore adds its
// width at the box's rows, which covers the rest of the line. Painting only touches faint pixels,
// so visible text in these rows is kept.
export function paintAreasForFinding(findingBox: Rect, weakRegions: readonly Rect[]): Rect[] {
  const lineAreas: Rect[] = [findingBox];
  for (const weakRegion of weakRegions) {
    if (rectsOverlap(weakRegion, findingBox)) {
      lineAreas.push({
        left: weakRegion.left,
        top: findingBox.top,
        right: weakRegion.right,
        bottom: findingBox.bottom,
      });
    }
  }
  return lineAreas;
}
