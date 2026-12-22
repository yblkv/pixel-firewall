import type { RgbColor } from '../color/rgb.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { pixelOffset, readPixel, rectHeight, rectWidth } from './rgb-image.js';

// Each colour is packed into one number (0xRRGGBB), which makes it cheap to compare and to store in a
// table.
const RED_SHIFT = 16;
const GREEN_SHIFT = 8;
const BYTE_MASK = 0xff;

// Multiplier for the hash of a colour. Any large odd number spreads the colours over the table well.
const HASH_MULTIPLIER = 0x9e3779b1;

function unpackColor(packedColor: number): RgbColor {
  return {
    red: (packedColor >> RED_SHIFT) & BYTE_MASK,
    green: (packedColor >> GREEN_SHIFT) & BYTE_MASK,
    blue: packedColor & BYTE_MASK,
  };
}

// The colour that covers the most pixels of the rectangle. This is the local background.
// Counting goes through a hash table: each pixel is visited once, with no sorting. A tie goes to the
// smaller colour, so the result is the same for the same pixels every time.
// The rectangle must not be empty.
export function findMostFrequentColor(image: RgbImage, rect: Rect): RgbColor {
  const pixelCount = rectWidth(rect) * rectHeight(rect);
  // The table is at least twice as large as the pixel count, so it is at most half full and probing stays short.
  let tableBits = 1;
  while (2 ** tableBits < pixelCount * 2) {
    tableBits++;
  }
  const tableMask = 2 ** tableBits - 1;
  const hashShift = 32 - tableBits;
  // Stores colour + 1 in each slot, so that 0 can mean "empty" (colour 0 is black).
  const slotKeys = new Uint32Array(tableMask + 1);
  const slotCounts = new Uint32Array(tableMask + 1);
  // The best colour so far. Counts only grow, so the final best is the most frequent colour.
  let bestColor = 0;
  let bestCount = 0;
  // Neighbouring pixels are often the same colour, so the slot of the last colour is reused and the
  // hash is not computed again.
  let lastColor = -1;
  let lastSlot = 0;
  for (let row = rect.top; row < rect.bottom; row++) {
    for (let column = rect.left; column < rect.right; column++) {
      const offset = pixelOffset(image, column, row);
      const red = image.pixels[offset] ?? 0;
      const green = image.pixels[offset + 1] ?? 0;
      const blue = image.pixels[offset + 2] ?? 0;
      const color = (red << RED_SHIFT) | (green << GREEN_SHIFT) | blue;
      if (color !== lastColor) {
        const key = color + 1;
        let slot = Math.imul(key, HASH_MULTIPLIER) >>> hashShift;
        while (slotKeys[slot] !== 0 && slotKeys[slot] !== key) {
          slot = (slot + 1) & tableMask;
        }
        slotKeys[slot] = key;
        lastColor = color;
        lastSlot = slot;
      }
      const count = (slotCounts[lastSlot] ?? 0) + 1;
      slotCounts[lastSlot] = count;
      if (count > bestCount || (count === bestCount && color < bestColor)) {
        bestCount = count;
        bestColor = color;
      }
    }
  }
  return unpackColor(bestColor);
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
