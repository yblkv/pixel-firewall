import { contrastRatio } from '../color/contrast.js';
import { isIndistinguishable } from '../color/visibility.js';
import { FAINT_NOISE_FLOOR } from './enhance.js';
import type { PixelWord } from './ocr-regions.js';
import { isWordOnPaper } from './paper-ring.js';
import { findBackgroundAndInkColor } from './region-colors.js';
import type { Rect, RgbImage } from './rgb-image.js';

export interface HiddenWord {
  readonly text: string;
  readonly rect: Rect;
  // Contrast between the letters and the background, as a person would see it.
  readonly contrastRatio: number;
  // True when the word sits on paper: its surroundings match the background. Text on paper is strong
  // evidence by itself. A word without paper around it is kept only with other words of its block.
  readonly isOnPaper: boolean;
}

// OCR reads the enhanced picture, which says nothing about what a person sees. So each word is checked
// again on the original pixels. The letters are the colour of the pixels that enhancement did not erase.
// Only words whose letters are indistinguishable from their background are kept. Visible words are
// never findings, even when OCR read them.
export function findHiddenWords(
  image: RgbImage,
  words: readonly PixelWord[],
  erasedPixels: Uint8Array,
): HiddenWord[] {
  const hiddenWords: HiddenWord[] = [];
  for (const word of words) {
    const { background, inkColor } = findBackgroundAndInkColor(
      image,
      word.rect,
      erasedPixels,
      FAINT_NOISE_FLOOR,
    );
    // No letters at all: OCR invented the word over empty paper. Reporting it would claim a contrast
    // of 1.00:1 for nothing.
    if (inkColor === null) {
      continue;
    }
    if (isIndistinguishable(inkColor, background)) {
      hiddenWords.push({
        text: word.text,
        rect: word.rect,
        contrastRatio: contrastRatio(inkColor, background),
        isOnPaper: isWordOnPaper(image, word.rect, background),
      });
    }
  }
  return hiddenWords;
}
