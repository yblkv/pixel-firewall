import type { RgbColor } from './rgb.js';
import { srgbChannelToLinear } from './rgb.js';

// WCAG's luminance weights for linear red, green and blue. Green counts most because the eye is
// most sensitive to it.
const RED_LUMINANCE_WEIGHT = 0.2126;
const GREEN_LUMINANCE_WEIGHT = 0.7152;
const BLUE_LUMINANCE_WEIGHT = 0.0722;

// WCAG adds this offset to both luminances so that pure black does not divide by zero.
const WCAG_LUMINANCE_OFFSET = 0.05;

export function relativeLuminance(color: RgbColor): number {
  return (
    RED_LUMINANCE_WEIGHT * srgbChannelToLinear(color.red) +
    GREEN_LUMINANCE_WEIGHT * srgbChannelToLinear(color.green) +
    BLUE_LUMINANCE_WEIGHT * srgbChannelToLinear(color.blue)
  );
}

// Returns a value from 1 (no contrast) to 21 (black on white). The order of the arguments does
// not matter: the lighter color always goes on top.
export function contrastRatio(first: RgbColor, second: RgbColor): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  const lighterLuminance = Math.max(firstLuminance, secondLuminance);
  const darkerLuminance = Math.min(firstLuminance, secondLuminance);
  return (lighterLuminance + WCAG_LUMINANCE_OFFSET) / (darkerLuminance + WCAG_LUMINANCE_OFFSET);
}
