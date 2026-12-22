import type { MeasuredText } from '../measured.js';

// Text smaller than this is a few pixels high, which is too small to read.
export const MINIMUM_VISIBLE_FONT_PX = 4;

export function checkTinyFont(node: MeasuredText): string | undefined {
  if (node.effectiveFontSizePx >= MINIMUM_VISIBLE_FONT_PX) {
    return undefined;
  }
  return `font size ${Number(node.effectiveFontSizePx.toFixed(2))}px`;
}
