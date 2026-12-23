import type { Box } from '../../core/finding.js';
import { BYTES_PER_PIXEL, pixelOffset, type RgbImage } from '../../pixels/rgb-image.js';

// The part of a capture that covers one box. The capture's scale is read from its size, so a capture taken at a
// higher device pixel ratio is cropped in its own pixels. Returns an empty image when the box is not in the capture.
export function cropCapture(image: RgbImage, captureBox: Box, box: Box): RgbImage {
  const scaleX = image.width / captureBox.width;
  const scaleY = image.height / captureBox.height;
  const left = clampTo(Math.round((box.x - captureBox.x) * scaleX), 0, image.width);
  const top = clampTo(Math.round((box.y - captureBox.y) * scaleY), 0, image.height);
  const right = clampTo(Math.round((box.x + box.width - captureBox.x) * scaleX), 0, image.width);
  const bottom = clampTo(Math.round((box.y + box.height - captureBox.y) * scaleY), 0, image.height);
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  const rowBytes = width * BYTES_PER_PIXEL;
  const pixels = Buffer.alloc(rowBytes * height);
  for (let row = 0; row < height; row++) {
    const sourceStart = pixelOffset(image, left, top + row);
    image.pixels.copy(pixels, row * rowBytes, sourceStart, sourceStart + rowBytes);
  }
  return { width, height, pixels };
}

function clampTo(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
