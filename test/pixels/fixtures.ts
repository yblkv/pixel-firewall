import sharp from 'sharp';
import type { RgbColor } from '../../src/color/rgb.js';
import type { RgbImage } from '../../src/pixels/rgb-image.js';
import { BYTES_PER_PIXEL, pixelOffset } from '../../src/pixels/rgb-image.js';

// Test helpers: screenshots are drawn as SVG and converted with sharp, so no image files are stored
// in the repository. Text is drawn in Arial-like fonts at 20 px or more, which OCR reads reliably.

export function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function hexColorText(color: RgbColor): string {
  const channelHex = (value: number): string => value.toString(16).padStart(2, '0');
  return `#${channelHex(color.red)}${channelHex(color.green)}${channelHex(color.blue)}`;
}

export function svgDocument(
  width: number,
  height: number,
  background: string,
  body: string,
): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<rect width="${width}" height="${height}" fill="${background}"/>${body}</svg>`
  );
}

export function svgText(
  x: number,
  y: number,
  fontSize: number,
  color: string,
  text: string,
): string {
  return `<text x="${x}" y="${y}" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" fill="${color}">${escapeXml(text)}</text>`;
}

// Draws an SVG to a PNG buffer at 72 DPI, the density of browser screenshots.
export async function renderSvgToPng(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// sharp names the colour channels r, g and b, unlike the red, green and blue used in the project.
export async function solidPng(width: number, height: number, color: RgbColor): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: color.red, g: color.green, b: color.blue },
    },
  })
    .png()
    .toBuffer();
}

// An in-memory image with one colour everywhere, for tests that work on raw pixels.
export function createSolidImage(width: number, height: number, color: RgbColor): RgbImage {
  const pixels = Buffer.alloc(width * height * BYTES_PER_PIXEL);
  for (let index = 0; index < width * height; index++) {
    pixels[index * BYTES_PER_PIXEL] = color.red;
    pixels[index * BYTES_PER_PIXEL + 1] = color.green;
    pixels[index * BYTES_PER_PIXEL + 2] = color.blue;
  }
  return { width, height, pixels };
}

// Fills a rectangle (right and bottom exclusive) with one colour.
export function fillRect(
  image: RgbImage,
  left: number,
  top: number,
  right: number,
  bottom: number,
  color: RgbColor,
): void {
  for (let row = top; row < bottom; row++) {
    for (let column = left; column < right; column++) {
      const offset = pixelOffset(image, column, row);
      image.pixels[offset] = color.red;
      image.pixels[offset + 1] = color.green;
      image.pixels[offset + 2] = color.blue;
    }
  }
}

// Reads the colour of one pixel of a raw RGB image.
export function colorAt(image: RgbImage, column: number, row: number): RgbColor {
  const offset = pixelOffset(image, column, row);
  return {
    red: image.pixels[offset] ?? 0,
    green: image.pixels[offset + 1] ?? 0,
    blue: image.pixels[offset + 2] ?? 0,
  };
}

// Decodes a PNG/JPEG/WebP buffer to raw RGB pixels, the same way the tool reads its input.
export async function decodeToRgb(imageBuffer: Buffer): Promise<RgbImage> {
  const { data, info } = await sharp(imageBuffer)
    .flatten({ background: '#ffffff' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, pixels: data };
}
