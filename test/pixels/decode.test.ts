import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { cleanScreenshot } from '../../src/pixels/clean.js';
import { ScreenshotInputError } from '../../src/pixels/errors.js';
import { scanScreenshot } from '../../src/pixels/scan.js';
import { colorAt, decodeToRgb, solidPng } from './fixtures.js';

const WHITE = { red: 255, green: 255, blue: 255 };
const BLACK = { red: 0, green: 0, blue: 0 };

// Returns the error a promise rejects with, and fails the test if it does not reject.
async function captureError(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
  }
  throw new Error('The promise was expected to reject with an Error.');
}

// A plain light page has no faint tiles, so the check never starts OCR here.
async function scanPlainImage(input: Buffer, maximumPixelCount?: number) {
  return scanScreenshot(input, maximumPixelCount === undefined ? {} : { maximumPixelCount });
}

describe('input reading', () => {
  it('refuses a broken file with a clear message', async () => {
    const broken = Buffer.from('this is not an image at all, just text');

    const error = await captureError(scanPlainImage(broken));

    expect(error).toBeInstanceOf(ScreenshotInputError);
    expect(error.message).toMatch(/^Cannot read the image/);
  });

  it('refuses an empty file', async () => {
    const error = await captureError(scanPlainImage(Buffer.alloc(0)));

    expect(error).toBeInstanceOf(ScreenshotInputError);
  });

  it('refuses a GIF, because only PNG, JPEG and WebP are supported', async () => {
    const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#ffffff' } })
      .gif()
      .toBuffer();

    const error = await captureError(scanPlainImage(gif));

    expect(error.message).toMatch(/Unsupported image format "gif"/);
  });

  it('refuses an animated WebP with a message that says so', async () => {
    const firstFrame = await solidPng(20, 20, { red: 255, green: 0, blue: 0 });
    const secondFrame = await solidPng(20, 20, { red: 0, green: 255, blue: 0 });
    const animated = await sharp([firstFrame, secondFrame], { join: { animated: true } })
      .webp()
      .toBuffer();

    const error = await captureError(scanPlainImage(animated));

    expect(error.message).toMatch(/Animated images are not supported/);
  });

  it('refuses an image above the pixel limit and names the limit', async () => {
    const image = await solidPng(10, 10, WHITE);

    const error = await captureError(scanPlainImage(image, 99));

    expect(error.message).toBe('The image has 100 pixels, the limit is 99.');
  });

  it('accepts an image exactly at the pixel limit', async () => {
    const image = await solidPng(10, 10, WHITE);

    const result = await scanPlainImage(image, 100);

    expect(result.isComplete).toBe(true);
  });

  it('handles a 1x1 picture', async () => {
    const pixel = await solidPng(1, 1, { red: 10, green: 20, blue: 30 });

    const result = await scanPlainImage(pixel);

    expect(result.width).toBe(1);
    expect(result.height).toBe(1);
    expect(result.findings).toEqual([]);
  });

  it('handles a very narrow picture', async () => {
    const narrow = await solidPng(1, 300, WHITE);

    const result = await scanPlainImage(narrow);

    expect(result.height).toBe(300);
    expect(result.isComplete).toBe(true);
  });

  it('applies the EXIF orientation, so a rotated photo has its visible size', async () => {
    // The stored pixels are 200 wide and 100 high, but orientation 6 means "rotate 90 degrees".
    const stored = await sharp({
      create: { width: 200, height: 100, channels: 3, background: '#336699' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();

    const result = await scanPlainImage(stored);

    expect(result.width).toBe(100);
    expect(result.height).toBe(200);
  });

  it('drops EXIF metadata from the output, because metadata can hide text', async () => {
    const secretText = 'HIDDEN-NOTE-IN-EXIF';
    const withExif = await sharp({
      create: { width: 40, height: 40, channels: 3, background: '#ffffff' },
    })
      .jpeg()
      .withMetadata({ exif: { IFD0: { ImageDescription: secretText } } })
      .toBuffer();
    expect(withExif.includes(Buffer.from(secretText))).toBe(true);

    // 'strict' always re-encodes the picture. 'report' returns the original bytes, which keep the
    // metadata on purpose, so only a re-encoding mode can be checked for dropped metadata.
    const result = await cleanScreenshot(withExif, { mode: 'strict' });

    expect(result.image.includes(Buffer.from(secretText))).toBe(false);
  });

  it('makes transparent pixels white, so colour hidden under them does not survive', async () => {
    // Left half: fully transparent pixels that still carry black in their colour channels.
    // Right half: opaque black. After flattening, the left half must be white.
    const width = 8;
    const height = 4;
    const raw = Buffer.alloc(width * height * 4);
    for (let index = 0; index < width * height; index++) {
      const column = index % width;
      raw[index * 4 + 3] = column < 4 ? 0 : 255;
    }
    const transparentPng = await sharp(raw, { raw: { width, height, channels: 4 } })
      .png()
      .toBuffer();

    const result = await cleanScreenshot(transparentPng, { mode: 'report' });
    const decoded = await decodeToRgb(result.image);

    expect(colorAt(decoded, 0, 0)).toEqual(WHITE);
    expect(colorAt(decoded, 7, 0)).toEqual(BLACK);
  });
});
