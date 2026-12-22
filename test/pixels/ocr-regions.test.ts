import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { OcrEngine, OcrWord } from '../../src/pixels/ocr-engine.js';
import { MINIMUM_OCR_SIDE_PIXELS, readRegionsWithOcr } from '../../src/pixels/ocr-regions.js';
import type { Rect } from '../../src/pixels/rgb-image.js';
import { createSolidImage } from './fixtures.js';

const WHITE = { red: 255, green: 255, blue: 255 };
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

describe('readRegionsWithOcr picture size', () => {
  it('pads a tiny region with white up to the minimum size before OCR', async () => {
    const enhancedImage = createSolidImage(100, 100, WHITE);
    const region: Rect = { left: 10, top: 20, right: 12, bottom: 23 };
    const pictures: Buffer[] = [];

    await readRegionsWithOcr(
      enhancedImage,
      [region],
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
      createRecordingEngine(pictures),
      ONE_WORD_TIMEOUT_MILLISECONDS,
    );

    const metadata = await sharp(pictures[0]).metadata();
    // Upscaled by two: 80 by 60 pixels, no padding needed.
    expect(metadata.width).toBe(80);
    expect(metadata.height).toBe(60);
  });
});
