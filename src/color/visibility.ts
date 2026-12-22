import { contrastRatio } from './contrast.js';
import { chromaticDistance } from './oklab.js';
import type { RgbColor } from './rgb.js';

export const MINIMUM_VISIBLE_CONTRAST = 1.5;
export const MINIMUM_VISIBLE_CHROMATIC_DISTANCE = 0.08;

// WCAG contrast sees only brightness. Red and green of equal brightness give about 1:1 contrast,
// yet people tell them apart easily, so a color check is needed too.
// Both checks must fail for the text to count as indistinguishable. Lightness from Oklab is not used
// here: near black it exaggerates small differences, so nearly invisible text (#0a0a0a on black) would
// look visible to this check and slip through.
export function isIndistinguishable(foreground: RgbColor, background: RgbColor): boolean {
  return (
    contrastRatio(foreground, background) < MINIMUM_VISIBLE_CONTRAST &&
    chromaticDistance(foreground, background) < MINIMUM_VISIBLE_CHROMATIC_DISTANCE
  );
}
