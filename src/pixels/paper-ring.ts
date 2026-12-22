import type { RgbColor } from '../color/rgb.js';
import { FAINT_NOISE_FLOOR } from './enhance.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { clipRect, growRect, readPixel } from './rgb-image.js';

// Width of the ring around a word box that is checked for paper.
export const PAPER_RING_WIDTH = 6;

// Share of the ring that must match the word's background. Letters are sparse, so a word on plain
// paper has an almost complete ring of paper. A picture, a gradient or a coloured edge fills the ring
// with other colours, so the word is not hidden text on paper and is not reported.
export const MINIMUM_RING_PAPER_SHARE = 0.8;

// True when the ring around the word matches the word's background. A word that fills the whole
// picture has no ring at all; it is not treated as paper, so it is not reported (a missed word, never
// a false one).
export function isWordOnPaper(image: RgbImage, wordRect: Rect, background: RgbColor): boolean {
  const ringArea = clipRect(growRect(wordRect, PAPER_RING_WIDTH), image.width, image.height);
  let ringCount = 0;
  let paperCount = 0;
  for (let row = ringArea.top; row < ringArea.bottom; row++) {
    for (let column = ringArea.left; column < ringArea.right; column++) {
      const isInsideWord =
        column >= wordRect.left &&
        column < wordRect.right &&
        row >= wordRect.top &&
        row < wordRect.bottom;
      if (isInsideWord) {
        continue;
      }
      ringCount++;
      const pixel = readPixel(image, column, row);
      const largestDifference = Math.max(
        Math.abs(pixel.red - background.red),
        Math.abs(pixel.green - background.green),
        Math.abs(pixel.blue - background.blue),
      );
      if (largestDifference < FAINT_NOISE_FLOOR) {
        paperCount++;
      }
    }
  }
  return ringCount > 0 && paperCount >= MINIMUM_RING_PAPER_SHARE * ringCount;
}
