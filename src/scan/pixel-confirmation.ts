import { contrastRatio, relativeLuminance } from '../color/contrast.js';
import type { RgbColor } from '../color/rgb.js';
import type { Box } from '../core/finding.js';
import type { ReviewedFinding } from '../pixels/types.js';
import { boxesOverlap } from './box-overlap.js';

// A text counts as clearly visible when its brightest and darkest pixel have at least this contrast.
// 4.5:1 is WCAG's minimum for normal text. A text that is still fading in stays well below it.
export const CLEAR_TEXT_CONTRAST = 4.5;

// Contrast between the brightest and the darkest pixel of a region. The region is raw red, green, blue
// bytes. An empty region has no contrast, so it can never confirm a text.
export function regionContrast(rgbBytes: Buffer): number {
  let darkest: RgbColor | undefined;
  let darkestLuminance = Infinity;
  let brightest: RgbColor | undefined;
  let brightestLuminance = -Infinity;
  for (let offset = 0; offset + 2 < rgbBytes.length; offset += 3) {
    const color: RgbColor = {
      red: rgbBytes.readUInt8(offset),
      green: rgbBytes.readUInt8(offset + 1),
      blue: rgbBytes.readUInt8(offset + 2),
    };
    const luminance = relativeLuminance(color);
    if (luminance < darkestLuminance) {
      darkest = color;
      darkestLuminance = luminance;
    }
    if (luminance > brightestLuminance) {
      brightest = color;
      brightestLuminance = luminance;
    }
  }
  if (darkest === undefined || brightest === undefined) {
    return 1;
  }
  return contrastRatio(brightest, darkest);
}

// Decides whether a place that was blocked is now a visible text. Both must hold:
//  - the new picture of the place is not blocked by any pixel finding, and
//  - the place has clearly visible contrast, so there is a real text there and not only an empty place.
// The first rule keeps a text that is still faint. The second keeps an empty place blocked.
export function isPlaceConfirmed(
  placeBox: Box,
  pictureFindings: readonly ReviewedFinding[],
  placeRgbBytes: Buffer,
): boolean {
  const isStillBlocked = pictureFindings.some(
    (entry) =>
      entry.decision.action === 'block' &&
      entry.finding.box !== null &&
      boxesOverlap(entry.finding.box, placeBox),
  );
  if (isStillBlocked) {
    return false;
  }
  return regionContrast(placeRgbBytes) >= CLEAR_TEXT_CONTRAST;
}
