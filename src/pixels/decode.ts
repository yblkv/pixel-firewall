import sharp from 'sharp';
import { messageOf, ScreenshotInputError } from './errors.js';
import type { RgbImage } from './rgb-image.js';
import type { ScreenshotFormat, ScreenshotInput } from './types.js';

// Transparent pixels are replaced by white. Their colour underneath can carry hidden text, so it
// must not survive into the image we analyse.
const FLATTEN_BACKGROUND = '#ffffff';

export interface DecodedScreenshot {
  readonly format: ScreenshotFormat;
  readonly image: RgbImage;
}

function toSupportedFormat(formatName: string | undefined): ScreenshotFormat {
  if (formatName === 'png' || formatName === 'jpeg' || formatName === 'webp') {
    return formatName;
  }
  throw new ScreenshotInputError(
    `Unsupported image format "${formatName ?? 'unknown'}". Use PNG, JPEG or WebP.`,
  );
}

// Reads an image into plain RGB pixels. The image is rotated by its EXIF orientation first, so the
// pixels match what a person sees. Metadata is not kept: EXIF and comments can hide text too.
export async function decodeScreenshot(
  input: ScreenshotInput,
  maximumPixelCount: number,
): Promise<DecodedScreenshot> {
  let format: ScreenshotFormat;
  try {
    const metadata = await sharp(input).metadata();
    format = toSupportedFormat(metadata.format);
    if ((metadata.pages ?? 1) > 1) {
      throw new ScreenshotInputError('Animated images are not supported. Send a single frame.');
    }
    const { width, height } = metadata.autoOrient;
    if (width * height > maximumPixelCount) {
      throw new ScreenshotInputError(
        `The image has ${width * height} pixels, the limit is ${maximumPixelCount}.`,
      );
    }
  } catch (error) {
    if (error instanceof ScreenshotInputError) {
      throw error;
    }
    throw new ScreenshotInputError(`Cannot read the image: ${messageOf(error)}`);
  }

  try {
    const { data, info } = await sharp(input)
      .rotate()
      // Converting to sRGB first makes greyscale and CMYK inputs come out as three channels.
      .toColourspace('srgb')
      .flatten({ background: FLATTEN_BACKGROUND })
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) {
      throw new ScreenshotInputError(`Expected 3 colour channels, got ${info.channels}.`);
    }
    return {
      format,
      image: { width: info.width, height: info.height, pixels: data },
    };
  } catch (error) {
    if (error instanceof ScreenshotInputError) {
      throw error;
    }
    throw new ScreenshotInputError(`Cannot decode the image: ${messageOf(error)}`);
  }
}
