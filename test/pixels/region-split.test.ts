import { describe, expect, it } from 'vitest';
import type { EnhancedScreenshot, WeakTileMap } from '../../src/pixels/enhance.js';
import { buildOcrAreas, MAXIMUM_OCR_AREA_HEIGHT } from '../../src/pixels/region-split.js';
import type { Rect, RgbImage } from '../../src/pixels/rgb-image.js';
import { findRulingPixels } from '../../src/pixels/rulings.js';
import { TILE_SIZE } from '../../src/pixels/tile-backgrounds.js';
import { createSolidImage, fillRect } from './fixtures.js';

const WHITE = { red: 255, green: 255, blue: 255 };
const INK = { red: 76, green: 76, blue: 76 };

// Builds the enhanced picture of a test: white paper with the ink painted by the test, and every tile
// marked weak. The regions passed to buildOcrAreas are written by each test, as findWeakRegions would give them.
function enhancementWith(
  width: number,
  height: number,
  paint: (image: RgbImage) => void,
): EnhancedScreenshot {
  const image = createSolidImage(width, height, WHITE);
  paint(image);
  const tilesAcross = Math.ceil(width / TILE_SIZE);
  const tilesDown = Math.ceil(height / TILE_SIZE);
  const weakTiles: WeakTileMap = {
    tilesAcross,
    tilesDown,
    isWeak: new Uint8Array(tilesAcross * tilesDown).fill(1),
  };
  return {
    image,
    weakTiles,
    erasedPixels: new Uint8Array(width * height),
    texturedTiles: { tilesAcross, tilesDown, isWeak: new Uint8Array(tilesAcross * tilesDown) },
  };
}

function areasOf(enhancement: EnhancedScreenshot, regions: Rect[]): Rect[] {
  const rulingPixels = findRulingPixels(enhancement.image);
  return buildOcrAreas(
    enhancement,
    rulingPixels,
    regions,
    enhancement.image.width,
    enhancement.image.height,
  );
}

describe('buildOcrAreas', () => {
  it('passes a short area with text through unchanged, even with an empty weak tile in it', () => {
    // The empty tiles are not switched off for a short area: dropping them would move the crop edges.
    const height = 400;
    const enhancement = enhancementWith(64, height, (image) => {
      fillRect(image, 0, 100, 64, 101, INK);
    });
    const region: Rect = { left: 0, top: 0, right: 64, bottom: height };

    expect(areasOf(enhancement, [region])).toEqual([region]);
  });

  it('drops a short area that holds only rulings, so its lines do not start an OCR run', () => {
    const height = 400;
    const enhancement = enhancementWith(64, height, (image) => {
      fillRect(image, 10, 0, 11, height, INK);
    });
    const region: Rect = { left: 0, top: 0, right: 64, bottom: height };

    expect(areasOf(enhancement, [region])).toEqual([]);
  });

  it('drops a tall area that holds only rulings', () => {
    const height = 2600;
    const enhancement = enhancementWith(64, height, (image) => {
      fillRect(image, 10, 0, 11, height, INK);
      fillRect(image, 50, 0, 51, height, INK);
    });
    const region: Rect = { left: 0, top: 0, right: 64, bottom: height };

    expect(areasOf(enhancement, [region])).toEqual([]);
  });

  it('cuts a tall area inside a blank band and never through ink', () => {
    // Every row has ink across the full width except rows 1500 to 1519, which form the blank band.
    // The ink is spread over all tile columns, so no tile is switched off and the area keeps its width.
    const height = 4200;
    const bandTop = 1500;
    const bandBottom = 1520;
    const enhancement = enhancementWith(64, height, (image) => {
      for (let row = 0; row < height; row++) {
        if (row < bandTop || row >= bandBottom) {
          fillRect(image, 0, row, 64, row + 1, INK);
        }
      }
    });
    const region: Rect = { left: 0, top: 0, right: 64, bottom: height };

    const areas = areasOf(enhancement, [region]);

    // The pieces cover the whole area without gaps, and the first cut sits inside the blank band.
    expect(areas[0]?.top).toBe(0);
    expect(areas[areas.length - 1]?.bottom).toBe(height);
    for (let index = 1; index < areas.length; index++) {
      expect(areas[index]?.top).toBe(areas[index - 1]?.bottom);
    }
    const firstCut = areas[0]?.bottom ?? 0;
    expect(firstCut).toBeGreaterThanOrEqual(bandTop);
    expect(firstCut).toBeLessThanOrEqual(bandBottom);
    expect(firstCut).toBeLessThanOrEqual(MAXIMUM_OCR_AREA_HEIGHT);
  });

  it('keeps a tall area whole when it has no blank band', () => {
    const height = 4200;
    const enhancement = enhancementWith(64, height, (image) => {
      for (let row = 0; row < height; row++) {
        fillRect(image, 0, row, 64, row + 1, INK);
      }
    });
    const region: Rect = { left: 0, top: 0, right: 64, bottom: height };

    expect(areasOf(enhancement, [region])).toEqual([region]);
  });
});
