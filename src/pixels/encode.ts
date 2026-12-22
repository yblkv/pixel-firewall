import sharp from 'sharp';
import type { RgbImage } from './rgb-image.js';
import { BYTES_PER_PIXEL } from './rgb-image.js';
import type { ScreenshotFormat } from './types.js';

// JPEG and WebP are lossy. These qualities keep text edges clean. Chroma is not reduced for JPEG
// because colour bleeding would blur the coloured text the tool looks for.
const JPEG_QUALITY = 95;
const WEBP_QUALITY = 95;

// Output has no metadata: sharp drops EXIF, comments and ICC profiles by default, and we do not
// call withMetadata(), since metadata can carry hidden text.
export async function encodeScreenshot(image: RgbImage, format: ScreenshotFormat): Promise<Buffer> {
  const pipeline = sharp(image.pixels, {
    raw: { width: image.width, height: image.height, channels: BYTES_PER_PIXEL },
  });
  if (format === 'png') {
    return pipeline.png().toBuffer();
  }
  if (format === 'jpeg') {
    return pipeline.jpeg({ quality: JPEG_QUALITY, chromaSubsampling: '4:4:4' }).toBuffer();
  }
  return pipeline.webp({ quality: WEBP_QUALITY }).toBuffer();
}
