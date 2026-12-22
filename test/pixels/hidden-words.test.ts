import { describe, expect, it } from 'vitest';
import { findHiddenWords } from '../../src/pixels/hidden-words.js';
import type { PixelWord } from '../../src/pixels/ocr-regions.js';
import type { RgbImage } from '../../src/pixels/rgb-image.js';
import { createSolidImage, fillRect } from './fixtures.js';

const WHITE = { red: 255, green: 255, blue: 255 };
const BLACK = { red: 0, green: 0, blue: 0 };
const FAINT = { red: 250, green: 250, blue: 250 };
const FAINT_STROKE = { red: 246, green: 246, blue: 246 };

// Marks the pixels of a rectangle as erased, the way enhancement marks visible content.
function erasedMaskWith(
  image: RgbImage,
  left: number,
  top: number,
  right: number,
  bottom: number,
): Uint8Array {
  const mask = new Uint8Array(image.width * image.height);
  for (let row = top; row < bottom; row++) {
    for (let column = left; column < right; column++) {
      mask[row * image.width + column] = 1;
    }
  }
  return mask;
}

function noErasedPixels(image: RgbImage): Uint8Array {
  return new Uint8Array(image.width * image.height);
}

// Two word boxes on one white page. Each box is larger than its letters, like a real OCR box, so the
// paper is the most frequent colour and the letters are the colour that differs most. The first box
// holds black, visible letters. The second holds a stroke only a little darker than the paper, and
// its surroundings are paper, as on a real page.
function imageWithVisibleAndFaintWord() {
  const image = createSolidImage(120, 100, WHITE);
  fillRect(image, 10, 10, 70, 30, BLACK);
  fillRect(image, 10, 50, 60, 60, FAINT);
  const visibleWord: PixelWord = {
    text: 'visible',
    rect: { left: 0, top: 4, right: 70, bottom: 36 },
  };
  const faintWord: PixelWord = {
    text: 'faint',
    rect: { left: 0, top: 44, right: 70, bottom: 66 },
  };
  return { image, visibleWord, faintWord };
}

describe('findHiddenWords', () => {
  it('never reports a word that is visible on the original picture', () => {
    const { image, visibleWord } = imageWithVisibleAndFaintWord();

    expect(findHiddenWords(image, [visibleWord], noErasedPixels(image))).toEqual([]);
  });

  it('keeps a faint word and reports its contrast', () => {
    const { image, faintWord } = imageWithVisibleAndFaintWord();

    const hiddenWords = findHiddenWords(image, [faintWord], noErasedPixels(image));

    expect(hiddenWords).toHaveLength(1);
    expect(hiddenWords[0]?.text).toBe('faint');
    // #fafafa on white is 1.04:1, the contrast the finding's evidence shows.
    expect(hiddenWords[0]?.contrastRatio).toBeCloseTo(1.04, 2);
  });

  it('does not report a box with no letters in it, because OCR invented the word', () => {
    // A box of one colour: no letters, so nothing to compare against the paper.
    const image = createSolidImage(40, 20, FAINT);
    const emptyBox: PixelWord = {
      text: 'invented',
      rect: { left: 0, top: 0, right: 40, bottom: 20 },
    };

    expect(findHiddenWords(image, [emptyBox], noErasedPixels(image))).toEqual([]);
  });

  it('keeps only the faint word when both are proposed', () => {
    const { image, visibleWord, faintWord } = imageWithVisibleAndFaintWord();

    const hiddenWords = findHiddenWords(image, [visibleWord, faintWord], noErasedPixels(image));

    expect(hiddenWords.map((word) => word.text)).toEqual(['faint']);
  });

  it('still finds a faint word when a visible dot sits inside its box', () => {
    // The black dot is visible, so enhancement erased it. Its colour must not be taken as the ink
    // of the faint letters, or the word would look visible and vanish from the findings.
    const { image, faintWord } = imageWithVisibleAndFaintWord();
    fillRect(image, 20, 50, 22, 52, BLACK);
    const erasedPixels = erasedMaskWith(image, 19, 49, 23, 53);

    const hiddenWords = findHiddenWords(image, [faintWord], erasedPixels);

    expect(hiddenWords.map((word) => word.text)).toEqual(['faint']);
  });

  it('still finds a faint word when a thin visible line runs along its bottom', () => {
    const { image, faintWord } = imageWithVisibleAndFaintWord();
    fillRect(image, 0, 65, 70, 66, BLACK);
    const erasedPixels = erasedMaskWith(image, 0, 63, 70, 66);

    const hiddenWords = findHiddenWords(image, [faintWord], erasedPixels);

    expect(hiddenWords.map((word) => word.text)).toEqual(['faint']);
  });

  it('marks a faint word whose surroundings are busy, like a picture, as not on paper', () => {
    // Same faint word as before, but the 6 px ring around it is a gradient, so the word is not on paper.
    // Such a word is kept only together with other words of its block (see block-evidence tests).
    const image = createSolidImage(200, 100, WHITE);
    for (let column = 0; column < 200; column++) {
      // Clamped to 255, so the gradient stays a grey ramp and never wraps around.
      const level = Math.min(255, 120 + column);
      fillRect(image, column, 0, column + 1, 100, { red: level, green: level, blue: level });
    }
    fillRect(image, 60, 30, 100, 50, FAINT);
    fillRect(image, 64, 36, 68, 44, FAINT_STROKE);
    const faintWord: PixelWord = {
      text: 'Cars',
      rect: { left: 60, top: 30, right: 100, bottom: 50 },
    };

    const hiddenWords = findHiddenWords(image, [faintWord], noErasedPixels(image));

    expect(hiddenWords.map((word) => word.isOnPaper)).toEqual([false]);
  });

  it('marks the same faint word as on paper when its surroundings are paper', () => {
    // Control for the test above: only the surroundings differ, so the ring is what decides.
    const image = createSolidImage(200, 100, FAINT);
    fillRect(image, 64, 36, 68, 44, FAINT_STROKE);
    const faintWord: PixelWord = {
      text: 'Cars',
      rect: { left: 60, top: 30, right: 100, bottom: 50 },
    };

    const hiddenWords = findHiddenWords(image, [faintWord], noErasedPixels(image));

    expect(hiddenWords.map((word) => word.isOnPaper)).toEqual([true]);
  });
});
