import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { VIEWPORT_HEIGHT, VIEWPORT_WIDTH } from '../../src/scan/constants.js';
import type { ViewportPicture } from '../../src/scan/full-page.js';
import { putPicturesInPlace } from '../../src/scan/verify-pixel-findings.js';

const DOCUMENT_HEIGHT = 2000;
const GREY = 200;
const BLACK = 0;

// A picture of the whole page that is plain grey, so a copied row is easy to tell apart.
async function greyPage(height: number): Promise<Buffer> {
  return sharp(Buffer.alloc(VIEWPORT_WIDTH * height * 3, GREY), {
    raw: { width: VIEWPORT_WIDTH, height, channels: 3 },
  })
    .png()
    .toBuffer();
}

// A viewport picture that is all black and shows the document from the given row.
async function blackViewport(scrollY: number): Promise<ViewportPicture> {
  const png = await sharp(Buffer.alloc(VIEWPORT_WIDTH * VIEWPORT_HEIGHT * 3, BLACK), {
    raw: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT, channels: 3 },
  })
    .png()
    .toBuffer();
  return {
    png,
    reading: {
      scrollY,
      viewportHeight: VIEWPORT_HEIGHT,
      scrollHeight: DOCUMENT_HEIGHT,
      scrollWidth: VIEWPORT_WIDTH,
    },
    isStable: true,
  };
}

// Reads back the red value of one row of the picture: the first pixel of that row.
async function firstValueOfRow(png: Buffer, row: number): Promise<number> {
  const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  return data.readUInt8(row * VIEWPORT_WIDTH * 3);
}

describe('putPicturesInPlace', () => {
  it('puts a viewport picture over the rows it shows and keeps the rest of the page', async () => {
    const page = await greyPage(DOCUMENT_HEIGHT);
    const stitched = await putPicturesInPlace(page, DOCUMENT_HEIGHT, [await blackViewport(500)]);
    expect(await firstValueOfRow(stitched, 499)).toBe(GREY);
    expect(await firstValueOfRow(stitched, 500)).toBe(BLACK);
    expect(await firstValueOfRow(stitched, 500 + VIEWPORT_HEIGHT - 1)).toBe(BLACK);
    expect(await firstValueOfRow(stitched, 500 + VIEWPORT_HEIGHT)).toBe(GREY);
  });

  it('copies only the rows that the full-page picture has when the viewport reaches below it', async () => {
    // The page picture is shorter than the viewport would reach from this scroll position.
    const shortHeight = 1000;
    const page = await greyPage(shortHeight);
    const stitched = await putPicturesInPlace(page, shortHeight, [await blackViewport(700)]);
    expect(await firstValueOfRow(stitched, 699)).toBe(GREY);
    expect(await firstValueOfRow(stitched, 700)).toBe(BLACK);
    expect(await firstValueOfRow(stitched, shortHeight - 1)).toBe(BLACK);
  });

  it('returns the page unchanged when there are no pictures', async () => {
    const page = await greyPage(DOCUMENT_HEIGHT);
    const stitched = await putPicturesInPlace(page, DOCUMENT_HEIGHT, []);
    expect(await firstValueOfRow(stitched, 500)).toBe(GREY);
  });
});
