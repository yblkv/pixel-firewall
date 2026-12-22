import type { RgbColor } from '../color/rgb.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { pixelOffset, readPixel, rectHeight, rectWidth } from './rgb-image.js';

// Each colour is packed into one number (0xRRGGBB). Sorting plain numbers is much faster than
// sorting colour objects, and equal colours end up next to each other.
const RED_SHIFT = 16;
const GREEN_SHIFT = 8;
const BYTE_MASK = 0xff;

interface DistinctColors {
  readonly packedColors: Uint32Array;
  readonly counts: Uint32Array;
  readonly distinctCount: number;
}

function unpackColor(packedColor: number): RgbColor {
  return {
    red: (packedColor >> RED_SHIFT) & BYTE_MASK,
    green: (packedColor >> GREEN_SHIFT) & BYTE_MASK,
    blue: packedColor & BYTE_MASK,
  };
}

// Counts how often each colour appears in the rectangle. The rectangle must not be empty.
function countDistinctColors(image: RgbImage, rect: Rect): DistinctColors {
  const pixelCount = rectWidth(rect) * rectHeight(rect);
  const sortedColors = new Uint32Array(pixelCount);
  let index = 0;
  for (let row = rect.top; row < rect.bottom; row++) {
    for (let column = rect.left; column < rect.right; column++) {
      const offset = pixelOffset(image, column, row);
      const red = image.pixels[offset] ?? 0;
      const green = image.pixels[offset + 1] ?? 0;
      const blue = image.pixels[offset + 2] ?? 0;
      sortedColors[index] = (red << RED_SHIFT) | (green << GREEN_SHIFT) | blue;
      index++;
    }
  }
  sortedColors.sort();

  const packedColors = new Uint32Array(pixelCount);
  const counts = new Uint32Array(pixelCount);
  let distinctCount = 0;
  for (let position = 0; position < pixelCount; position++) {
    const color = sortedColors[position] ?? 0;
    if (distinctCount > 0 && packedColors[distinctCount - 1] === color) {
      counts[distinctCount - 1] = (counts[distinctCount - 1] ?? 0) + 1;
    } else {
      packedColors[distinctCount] = color;
      counts[distinctCount] = 1;
      distinctCount++;
    }
  }
  return { packedColors, counts, distinctCount };
}

function mostFrequentColorOf(distinct: DistinctColors): RgbColor {
  let bestIndex = 0;
  for (let index = 1; index < distinct.distinctCount; index++) {
    if ((distinct.counts[index] ?? 0) > (distinct.counts[bestIndex] ?? 0)) {
      bestIndex = index;
    }
  }
  return unpackColor(distinct.packedColors[bestIndex] ?? 0);
}

// The colour that covers the most pixels of the rectangle. This is the local background.
export function findMostFrequentColor(image: RgbImage, rect: Rect): RgbColor {
  return mostFrequentColorOf(countDistinctColors(image, rect));
}

function squaredDistance(first: RgbColor, second: RgbColor): number {
  const redDifference = first.red - second.red;
  const greenDifference = first.green - second.green;
  const blueDifference = first.blue - second.blue;
  return (
    redDifference * redDifference +
    greenDifference * greenDifference +
    blueDifference * blueDifference
  );
}

// The background is the most frequent colour of the box. The ink is the colour of the letters: the
// non-erased pixel that differs most from the background. Erased pixels (visible content and the
// edges around it) are left out, so a visible dot, line or neighbouring letter inside the box cannot
// make a faint word look visible. Pixels that differ by less than minimumDifference are rounding
// noise, not letters, so they do not count either.
export function findBackgroundAndInkColor(
  image: RgbImage,
  rect: Rect,
  erasedPixels: Uint8Array,
  minimumDifference: number,
): { readonly background: RgbColor; readonly inkColor: RgbColor | null } {
  const background = findMostFrequentColor(image, rect);
  let inkColor: RgbColor | null = null;
  let largestDistance = -1;
  for (let row = rect.top; row < rect.bottom; row++) {
    for (let column = rect.left; column < rect.right; column++) {
      if (erasedPixels[row * image.width + column] === 1) {
        continue;
      }
      const candidate = readPixel(image, column, row);
      const largestChannelDifference = Math.max(
        Math.abs(candidate.red - background.red),
        Math.abs(candidate.green - background.green),
        Math.abs(candidate.blue - background.blue),
      );
      if (largestChannelDifference < minimumDifference) {
        continue;
      }
      const distance = squaredDistance(candidate, background);
      if (distance > largestDistance) {
        largestDistance = distance;
        inkColor = candidate;
      }
    }
  }
  return { background, inkColor };
}
