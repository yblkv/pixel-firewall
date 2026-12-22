import { describe, expect, it } from 'vitest';
import { enhanceFaintContent } from '../../src/pixels/enhance.js';
import type { RgbImage } from '../../src/pixels/rgb-image.js';
import { createTileBackgrounds } from '../../src/pixels/tile-backgrounds.js';
import { colorAt, createSolidImage, fillRect } from './fixtures.js';

const WHITE = { red: 255, green: 255, blue: 255 };
const BLACK = { red: 0, green: 0, blue: 0 };
const WHITE_VALUE = 255;

async function enhanceOf(image: RgbImage) {
  return enhanceFaintContent(image, createTileBackgrounds(image));
}

async function countWeakTiles(image: RgbImage): Promise<number> {
  const result = await enhanceOf(image);
  return result.weakTiles.isWeak.reduce((sum, flag) => sum + flag, 0);
}

describe('enhanceFaintContent texture handling', () => {
  it('marks a tile of faint noise, like a photo, as textured and not as faint text', async () => {
    // Every pixel differs from the background by a different amount, so almost no pixel is paper.
    const image = createSolidImage(64, 64, WHITE);
    for (let row = 0; row < 64; row++) {
      for (let column = 0; column < 64; column++) {
        const level = 200 + ((column * 31 + row * 17) % 56);
        fillRect(image, column, row, column + 1, row + 1, {
          red: level,
          green: level,
          blue: level,
        });
      }
    }

    const result = await enhanceOf(image);

    expect(result.texturedTiles.isWeak.some((flag) => flag === 1)).toBe(true);
    expect(result.weakTiles.isWeak.every((flag) => flag === 0)).toBe(true);
  });

  it('keeps faint text on paper as faint text, not as texture', async () => {
    const image = createSolidImage(64, 64, WHITE);
    fillRect(image, 20, 20, 24, 24, { red: 250, green: 250, blue: 250 });

    const result = await enhanceOf(image);

    expect(result.texturedTiles.isWeak.every((flag) => flag === 0)).toBe(true);
    expect(result.weakTiles.isWeak[1 * 4 + 1]).toBe(1);
  });
});

describe('enhanceFaintContent', () => {
  it('stretches faint text to black on a white picture', async () => {
    // A 4x4 patch of #fafafa (5 levels below white) is too faint to see, but OCR must still read it.
    const image = createSolidImage(64, 64, WHITE);
    fillRect(image, 20, 20, 24, 24, { red: 250, green: 250, blue: 250 });

    const result = await enhanceOf(image);

    expect(colorAt(result.image, 21, 21).red).toBe(0);
    // The patch lies in tile column 1, row 1 of a 4x4 tile grid.
    expect(result.weakTiles.isWeak[1 * 4 + 1]).toBe(1);
  });

  it('erases visible content, so a black block leaves nothing behind', async () => {
    const image = createSolidImage(64, 64, WHITE);
    fillRect(image, 20, 20, 40, 40, BLACK);

    const result = await enhanceOf(image);

    expect(colorAt(result.image, 25, 25).red).toBe(WHITE_VALUE);
    expect(result.weakTiles.isWeak.every((flag) => flag === 0)).toBe(true);
  });

  it('leaves a smooth gradient empty', async () => {
    // 255 down to 235 across 400 px: about 0.05 level per pixel. Across a 48 px neighbourhood the
    // colour changes by about 2 levels, which stays under the noise floor, so nothing is stretched.
    // A steeper gradient is a weak tile: OCR checks it, and the honest-page tests cover that case.
    const image = createSolidImage(400, 16, WHITE);
    for (let column = 0; column < 400; column++) {
      const level = 255 - Math.floor((column * 20) / 400);
      fillRect(image, column, 0, column + 1, 16, { red: level, green: level, blue: level });
    }

    expect(await countWeakTiles(image)).toBe(0);
  });

  it('ignores differences below the noise floor of 4 levels', async () => {
    // A difference of 3 levels is rounding noise and must not make the tile weak.
    const image = createSolidImage(64, 64, WHITE);
    fillRect(image, 2, 2, 6, 6, { red: 252, green: 252, blue: 252 });

    expect(await countWeakTiles(image)).toBe(0);
  });

  it('treats a difference of 4 levels as faint content', async () => {
    const image = createSolidImage(64, 64, WHITE);
    fillRect(image, 2, 2, 6, 6, { red: 251, green: 251, blue: 251 });

    expect(await countWeakTiles(image)).toBeGreaterThan(0);
  });

  it('erases faint anti-aliasing next to visible content but keeps faint content farther away', async () => {
    // Visible black line at column 20. The light pixel at column 21 is next to it, so it is part of
    // the anti-aliased edge and is erased. The light pixel at column 30 is far away and is kept.
    const image = createSolidImage(64, 64, WHITE);
    fillRect(image, 20, 0, 21, 64, BLACK);
    fillRect(image, 21, 0, 22, 64, { red: 245, green: 245, blue: 245 });
    fillRect(image, 30, 0, 31, 64, { red: 245, green: 245, blue: 245 });

    const enhanced = (await enhanceOf(image)).image;

    expect(colorAt(enhanced, 21, 10).red).toBe(WHITE_VALUE);
    expect(colorAt(enhanced, 30, 10).red).toBe(0);
  });

  it('handles an image smaller than one tile', async () => {
    const image = createSolidImage(3, 2, WHITE);
    fillRect(image, 1, 0, 2, 1, { red: 240, green: 240, blue: 240 });

    expect((await enhanceOf(image)).image.width).toBe(3);
    expect(await countWeakTiles(image)).toBe(1);
  });
});
