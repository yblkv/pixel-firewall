import type { RgbColor } from '../color/rgb.js';

// Pixels are stored as raw bytes: red, green, blue for each pixel, rows one after another, no alpha.
// Working on plain bytes keeps the per-pixel loops fast enough for full screenshots.
export const BYTES_PER_PIXEL = 3;

export interface RgbImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: Buffer;
}

// A rectangle of pixels. Like in canvas code, right and bottom are exclusive: a rectangle from left 0
// to right 10 covers the columns 0..9.
export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function pixelOffset(image: RgbImage, column: number, row: number): number {
  return (row * image.width + column) * BYTES_PER_PIXEL;
}

export function readPixel(image: RgbImage, column: number, row: number): RgbColor {
  const offset = pixelOffset(image, column, row);
  return {
    red: image.pixels[offset] ?? 0,
    green: image.pixels[offset + 1] ?? 0,
    blue: image.pixels[offset + 2] ?? 0,
  };
}

export function writePixel(image: RgbImage, column: number, row: number, color: RgbColor): void {
  const offset = pixelOffset(image, column, row);
  image.pixels[offset] = color.red;
  image.pixels[offset + 1] = color.green;
  image.pixels[offset + 2] = color.blue;
}

export function rectWidth(rect: Rect): number {
  return rect.right - rect.left;
}

export function rectHeight(rect: Rect): number {
  return rect.bottom - rect.top;
}

export function isEmptyRect(rect: Rect): boolean {
  return rect.right <= rect.left || rect.bottom <= rect.top;
}

// Keeps a rectangle inside an image of the given size. The result may be empty when the rectangle
// lies completely outside the image.
export function clipRect(rect: Rect, width: number, height: number): Rect {
  return {
    left: Math.max(0, rect.left),
    top: Math.max(0, rect.top),
    right: Math.min(width, rect.right),
    bottom: Math.min(height, rect.bottom),
  };
}

export function growRect(rect: Rect, margin: number): Rect {
  return {
    left: rect.left - margin,
    top: rect.top - margin,
    right: rect.right + margin,
    bottom: rect.bottom + margin,
  };
}

export function intersectRects(first: Rect, second: Rect): Rect {
  return {
    left: Math.max(first.left, second.left),
    top: Math.max(first.top, second.top),
    right: Math.min(first.right, second.right),
    bottom: Math.min(first.bottom, second.bottom),
  };
}

export function unionRects(first: Rect, second: Rect): Rect {
  return {
    left: Math.min(first.left, second.left),
    top: Math.min(first.top, second.top),
    right: Math.max(first.right, second.right),
    bottom: Math.max(first.bottom, second.bottom),
  };
}

export function rectsOverlap(first: Rect, second: Rect): boolean {
  return !isEmptyRect(intersectRects(first, second));
}
