import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { OcrEngine, OcrWord } from '../../src/pixels/ocr-engine.js';
import { MINIMUM_OCR_SIDE_PIXELS, readRegionsWithOcr } from '../../src/pixels/ocr-regions.js';
import type { Rect, RgbImage } from '../../src/pixels/rgb-image.js';
import { findRulingPixels } from '../../src/pixels/rulings.js';
import { createSolidImage, fillRect } from './fixtures.js';

const WHITE = { red: 255, green: 255, blue: 255 };
const INK = { red: 76, green: 76, blue: 76 };
const ONE_WORD_TIMEOUT_MILLISECONDS = 10_000;

// A fake engine: it remembers every picture it was given and reports one word at the top left corner
// of each picture, so the tests can check both the picture sizes and the coordinates of the words.
function createRecordingEngine(pictures: Buffer[]): OcrEngine {
  const oneWord: OcrWord = { text: 'ab', confidence: 90, left: 0, top: 0, right: 10, bottom: 10 };
  return {
    async recognize(imagePng: Buffer): Promise<OcrWord[]> {
      pictures.push(imagePng);
      return [oneWord];
    },
    async close(): Promise<void> {},
  };
}

// A ruling mask with no rulings in it, for tests that are not about lines.
function noRulings(image: RgbImage): Uint8Array {
  return new Uint8Array(image.width * image.height);
}

// The red value of one pixel of a PNG the OCR input was encoded to.
async function redValueInPng(png: Buffer, column: number, row: number): Promise<number> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  return data[(row * info.width + column) * info.channels] ?? -1;
}

describe('readRegionsWithOcr picture size', () => {
  it('pads a tiny region with white up to the minimum size before OCR', async () => {
    const enhancedImage = createSolidImage(100, 100, WHITE);
    const region: Rect = { left: 10, top: 20, right: 12, bottom: 23 };
    const pictures: Buffer[] = [];

    await readRegionsWithOcr(
      enhancedImage,
      [region],
      noRulings(enhancedImage),
      createRecordingEngine(pictures),
      ONE_WORD_TIMEOUT_MILLISECONDS,
    );

    const metadata = await sharp(pictures[0]).metadata();
    expect(metadata.width).toBe(MINIMUM_OCR_SIDE_PIXELS);
    expect(metadata.height).toBe(MINIMUM_OCR_SIDE_PIXELS);
  });

  it('keeps the word coordinates when the region is padded', async () => {
    // Padding is added on the right and the bottom only, so the word stays at the region's corner.
    const enhancedImage = createSolidImage(100, 100, WHITE);
    const region: Rect = { left: 10, top: 20, right: 12, bottom: 23 };

    const reading = await readRegionsWithOcr(
      enhancedImage,
      [region],
      noRulings(enhancedImage),
      createRecordingEngine([]),
      ONE_WORD_TIMEOUT_MILLISECONDS,
    );

    expect(reading.words).toHaveLength(1);
    expect(reading.words[0]?.rect).toEqual({ left: 10, top: 20, right: 15, bottom: 25 });
  });

  it('does not pad a region that is already large enough', async () => {
    const enhancedImage = createSolidImage(200, 200, WHITE);
    const region: Rect = { left: 0, top: 0, right: 40, bottom: 30 };
    const pictures: Buffer[] = [];

    await readRegionsWithOcr(
      enhancedImage,
      [region],
      noRulings(enhancedImage),
      createRecordingEngine(pictures),
      ONE_WORD_TIMEOUT_MILLISECONDS,
    );

    const metadata = await sharp(pictures[0]).metadata();
    // Upscaled by two: 80 by 60 pixels, no padding needed.
    expect(metadata.width).toBe(80);
    expect(metadata.height).toBe(60);
  });
});

describe('rulings in the OCR input', () => {
  it('paints a ruling white in the OCR input and keeps a letter stroke that crosses it', async () => {
    // A 360 px horizontal line crosses a 3 px vertical stroke, 40 px tall. The stroke is text, so its
    // pixels stay ink where it crosses the line. The rest of the line is painted white for OCR.
    const enhancedImage = createSolidImage(360, 60, WHITE);
    fillRect(enhancedImage, 0, 30, 360, 31, INK);
    fillRect(enhancedImage, 180, 10, 183, 50, INK);
    const rulingPixels = findRulingPixels(enhancedImage);
    const pictures: Buffer[] = [];

    await readRegionsWithOcr(
      enhancedImage,
      [{ left: 0, top: 0, right: 360, bottom: 60 }],
      rulingPixels,
      createRecordingEngine(pictures),
      ONE_WORD_TIMEOUT_MILLISECONDS,
    );

    // The OCR input is upscaled by two, so source pixel (x, y) is at (2x + 1, 2y + 1) in it.
    const lineOnlyRed = await redValueInPng(pictures[0] ?? Buffer.alloc(0), 2 * 50 + 1, 2 * 30 + 1);
    const crossingRed = await redValueInPng(
      pictures[0] ?? Buffer.alloc(0),
      2 * 181 + 1,
      2 * 30 + 1,
    );
    expect(lineOnlyRed).toBeGreaterThan(250);
    expect(crossingRed).toBeLessThan(200);
  });

  it('leaves the enhanced picture itself unchanged', async () => {
    const enhancedImage = createSolidImage(360, 60, WHITE);
    fillRect(enhancedImage, 0, 30, 360, 31, INK);
    const rulingPixels = findRulingPixels(enhancedImage);
    const pixelsBefore = Buffer.from(enhancedImage.pixels);

    await readRegionsWithOcr(
      enhancedImage,
      [{ left: 0, top: 0, right: 360, bottom: 60 }],
      rulingPixels,
      createRecordingEngine([]),
      ONE_WORD_TIMEOUT_MILLISECONDS,
    );

    expect(enhancedImage.pixels.equals(pixelsBefore)).toBe(true);
  });
});
