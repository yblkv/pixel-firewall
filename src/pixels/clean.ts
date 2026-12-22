import { readFile } from 'node:fs/promises';
import { analyzeScreenshot } from './analyze.js';
import { encodeScreenshot } from './encode.js';
import { paintIndistinguishablePixels } from './paint.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { clipRect, growRect } from './rgb-image.js';
import type { ScreenshotCleanResult, ScreenshotInput, ScreenshotOptions } from './types.js';
import { DEFAULT_SCREENSHOT_MODE } from './types.js';

// OCR boxes stop at the outer edge of the letters, while anti-aliased edges reach a little further.
// Painting extends the area by this many pixels so that such edge pixels go too.
export const PAINT_MARGIN = 2;

// A path is read again, because the decoded pixels are not the original file bytes.
async function readOriginalBytes(input: ScreenshotInput): Promise<Buffer> {
  return typeof input === 'string' ? readFile(input) : input;
}

// Finds hidden text and paints it over. 'report' returns the image unchanged. 'balanced' paints the
// found areas. 'strict' (and 'balanced' when the check did not finish) paints every faint pixel of
// the whole image, because a model reads other languages that OCR does not know.
export async function cleanScreenshot(
  input: ScreenshotInput,
  options: ScreenshotOptions = {},
): Promise<ScreenshotCleanResult> {
  const mode = options.mode ?? DEFAULT_SCREENSHOT_MODE;
  const analysis = await analyzeScreenshot(input, options);
  const source = analysis.image;
  // Decisions are made on the untouched pixels of `source`; the painting goes into this copy.
  const paintedPixels = Buffer.from(source.pixels);
  const isWholeImageFlattened = mode === 'strict' || (mode === 'balanced' && !analysis.isComplete);

  let changedPixelCount = 0;
  if (isWholeImageFlattened) {
    const wholeImage: Rect = { left: 0, top: 0, right: source.width, bottom: source.height };
    changedPixelCount = paintIndistinguishablePixels(
      source,
      paintedPixels,
      wholeImage,
      analysis.backgrounds,
    );
  } else if (mode === 'balanced') {
    for (const blockedArea of analysis.blockedAreas) {
      const paddedArea = clipRect(growRect(blockedArea, PAINT_MARGIN), source.width, source.height);
      changedPixelCount += paintIndistinguishablePixels(
        source,
        paintedPixels,
        paddedArea,
        analysis.backgrounds,
      );
    }
  }

  const cleanedImage: RgbImage = {
    width: source.width,
    height: source.height,
    pixels: paintedPixels,
  };
  // 'report' returns the original bytes, so the file is untouched. They keep their metadata (EXIF,
  // comments): the report is about what the picture shows, and the picture itself is not re-encoded.
  // Other modes re-encode the painted pixels and drop the metadata, because it can hide text too.
  const image =
    mode === 'report'
      ? await readOriginalBytes(input)
      : await encodeScreenshot(cleanedImage, analysis.format);
  return {
    format: analysis.format,
    width: source.width,
    height: source.height,
    findings: analysis.findings,
    isComplete: analysis.isComplete,
    incompleteReason: analysis.incompleteReason,
    textureAreas: analysis.textureAreas,
    image,
    mode,
    isWholeImageFlattened,
    changedPixelCount,
  };
}
