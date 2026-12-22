import sharp from 'sharp';
import { messageOf } from './errors.js';
import type { OcrEngine, OcrWord } from './ocr-engine.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { BYTES_PER_PIXEL, clipRect, pixelOffset, rectHeight, rectWidth } from './rgb-image.js';

// Tesseract reads small letters poorly. The region is enlarged this many times before OCR.
export const OCR_UPSCALE_FACTOR = 2;

// Tesseract's guesses below this confidence are mostly noise. 60 keeps real words and drops the rest.
export const MINIMUM_WORD_CONFIDENCE = 60;

// A word must contain two letters or digits in a row. This drops single stray marks that OCR
// sometimes reports for noise.
const TWO_CHARACTERS_IN_A_ROW = /[\p{L}\p{N}]{2}/u;

// Tells the OCR resolution to tesseract. Without it, tesseract guesses the resolution, and the guess
// can differ between runs.
const OCR_DENSITY_DPI = 72;

// A word found by OCR, placed in the coordinates of the original screenshot.
export interface PixelWord {
  readonly text: string;
  readonly rect: Rect;
}

export interface RegionReading {
  readonly words: readonly PixelWord[];
  // Null when every region was read. Otherwise the reason, and the words are only a part of the result.
  readonly incompleteReason: string | null;
}

export function isPlausibleWord(word: OcrWord): boolean {
  return word.confidence >= MINIMUM_WORD_CONFIDENCE && TWO_CHARACTERS_IN_A_ROW.test(word.text);
}

// Tesseract warns about pictures this small and reads them badly. Smaller regions get white padding on
// the right and the bottom. The padding does not move any coordinate, and white is the paper colour of
// the enhanced picture, so it adds no text. The value is a safe guess: the warning could not be
// reproduced on demand, so it is not measured against tesseract's exact limit.
export const MINIMUM_OCR_SIDE_PIXELS = 32;

const WHITE_PADDING = { r: 255, g: 255, b: 255 };

const WHITE_BYTE = 255;

// Copies one region out of the enhanced picture. Pixels of rulings are painted white in this copy only.
// A line through a word cuts its letters for tesseract, so OCR reads the word better without the line.
// The enhanced picture keeps the line, so the paint areas and the checks on the original pixels do not change.
function copyRegionPixels(enhancedImage: RgbImage, region: Rect, rulingPixels: Uint8Array): Buffer {
  const regionWidth = rectWidth(region);
  const regionHeight = rectHeight(region);
  const rowBytes = regionWidth * BYTES_PER_PIXEL;
  const regionPixels = Buffer.alloc(rowBytes * regionHeight);
  for (let row = 0; row < regionHeight; row++) {
    const sourceRow = region.top + row;
    const sourceStart = pixelOffset(enhancedImage, region.left, sourceRow);
    enhancedImage.pixels.copy(regionPixels, row * rowBytes, sourceStart, sourceStart + rowBytes);
    for (let column = 0; column < regionWidth; column++) {
      if (rulingPixels[sourceRow * enhancedImage.width + region.left + column] === 1) {
        const target = row * rowBytes + column * BYTES_PER_PIXEL;
        regionPixels.fill(WHITE_BYTE, target, target + BYTES_PER_PIXEL);
      }
    }
  }
  return regionPixels;
}

// Cuts one region out of the enhanced picture and enlarges it. Only the region is sent to OCR,
// so the time grows with the size of the faint areas, not with the whole screenshot.
async function encodeRegionForOcr(
  enhancedImage: RgbImage,
  region: Rect,
  rulingPixels: Uint8Array,
): Promise<Buffer> {
  const upscaledWidth = rectWidth(region) * OCR_UPSCALE_FACTOR;
  const upscaledHeight = rectHeight(region) * OCR_UPSCALE_FACTOR;
  const paddedWidth = Math.max(upscaledWidth, MINIMUM_OCR_SIDE_PIXELS);
  const paddedHeight = Math.max(upscaledHeight, MINIMUM_OCR_SIDE_PIXELS);
  return sharp(copyRegionPixels(enhancedImage, region, rulingPixels), {
    raw: { width: rectWidth(region), height: rectHeight(region), channels: BYTES_PER_PIXEL },
  })
    .resize({ width: upscaledWidth, height: upscaledHeight })
    .extend({
      right: paddedWidth - upscaledWidth,
      bottom: paddedHeight - upscaledHeight,
      background: WHITE_PADDING,
    })
    .withMetadata({ density: OCR_DENSITY_DPI })
    .png()
    .toBuffer();
}

// OCR coordinates are in the enlarged region. Divide by the factor and move by the region's position.
function toScreenshotWord(
  word: OcrWord,
  region: Rect,
  imageWidth: number,
  imageHeight: number,
): PixelWord {
  return {
    text: word.text,
    rect: clipRect(
      {
        left: region.left + Math.floor(word.left / OCR_UPSCALE_FACTOR),
        top: region.top + Math.floor(word.top / OCR_UPSCALE_FACTOR),
        right: region.left + Math.ceil(word.right / OCR_UPSCALE_FACTOR),
        bottom: region.top + Math.ceil(word.bottom / OCR_UPSCALE_FACTOR),
      },
      imageWidth,
      imageHeight,
    ),
  };
}

// Reads all regions at the same time (the engine has several workers). Stops after the time limit
// and returns the words of the regions that were finished. rulingPixels marks the lines that are
// painted white in the OCR input (see copyRegionPixels).
export async function readRegionsWithOcr(
  enhancedImage: RgbImage,
  regions: readonly Rect[],
  rulingPixels: Uint8Array,
  engine: OcrEngine,
  timeoutMilliseconds: number,
): Promise<RegionReading> {
  const words: PixelWord[] = [];
  let failureMessage: string | null = null;

  // Every region job catches its own errors, so Promise.all below never rejects.
  const regionJobs = regions.map(async (region) => {
    try {
      const regionPng = await encodeRegionForOcr(enhancedImage, region, rulingPixels);
      const recognizedWords = await engine.recognize(regionPng);
      for (const word of recognizedWords) {
        if (isPlausibleWord(word)) {
          words.push(toScreenshotWord(word, region, enhancedImage.width, enhancedImage.height));
        }
      }
    } catch (error) {
      failureMessage ??= messageOf(error);
    }
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeLimit = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMilliseconds);
  });
  const allDone = Promise.all(regionJobs).then(() => 'done' as const);
  const outcome = await Promise.race([allDone, timeLimit]);
  clearTimeout(timer);

  // Copy the list now: a job that is still running after the time limit must not change the result.
  const finishedWords = [...words];
  if (failureMessage !== null) {
    return { words: finishedWords, incompleteReason: `OCR failed: ${failureMessage}` };
  }
  if (outcome === 'timeout') {
    return {
      words: finishedWords,
      incompleteReason: `OCR did not finish within ${timeoutMilliseconds} ms.`,
    };
  }
  return { words: finishedWords, incompleteReason: null };
}
