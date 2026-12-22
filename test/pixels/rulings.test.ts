import { describe, expect, it } from 'vitest';
import type { EnhancedScreenshot, WeakTileMap } from '../../src/pixels/enhance.js';
import type { RgbImage } from '../../src/pixels/rgb-image.js';
import {
  findRulingPixels,
  RULING_MAXIMUM_THICKNESS,
  RULING_MINIMUM_LENGTH,
  withoutRulingTiles,
} from '../../src/pixels/rulings.js';
import { TILE_SIZE } from '../../src/pixels/tile-backgrounds.js';
import { createSolidImage, fillRect } from './fixtures.js';

const WHITE = { red: 255, green: 255, blue: 255 };
const INK = { red: 76, green: 76, blue: 76 };

// Builds the enhanced picture of a test: white paper with the ink painted by the test, and every tile
// marked weak, so each test decides by itself which tiles it expects to be switched off.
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
  const noTiles: WeakTileMap = {
    tilesAcross,
    tilesDown,
    isWeak: new Uint8Array(tilesAcross * tilesDown),
  };
  return {
    image,
    weakTiles,
    erasedPixels: new Uint8Array(width * height),
    texturedTiles: noTiles,
  };
}

function countRulingPixels(rulingPixels: Uint8Array): number {
  let count = 0;
  for (const flag of rulingPixels) {
    count += flag;
  }
  return count;
}

function isTileWeak(weakTiles: WeakTileMap, tileColumn: number, tileRow: number): boolean {
  return weakTiles.isWeak[tileRow * weakTiles.tilesAcross + tileColumn] === 1;
}

describe('ruling pixels', () => {
  it('counts a vertical line of exactly the minimum length as a ruling', () => {
    const enhancement = enhancementWith(64, 400, (image) => {
      fillRect(image, 40, 0, 41, RULING_MINIMUM_LENGTH, INK);
    });

    const rulingPixels = findRulingPixels(enhancement.image);

    expect(countRulingPixels(rulingPixels)).toBe(RULING_MINIMUM_LENGTH);
  });

  it('counts a vertical line that runs into the bottom edge of the picture', () => {
    // The run ends at the picture edge, not at a blank pixel, so it is checked after the last row.
    const enhancement = enhancementWith(64, 500, (image) => {
      fillRect(image, 40, 100, 41, 500, INK);
    });

    const rulingPixels = findRulingPixels(enhancement.image);

    expect(countRulingPixels(rulingPixels)).toBe(400);
  });

  it('counts a horizontal line that runs into the right edge of the picture', () => {
    const enhancement = enhancementWith(500, 64, (image) => {
      fillRect(image, 100, 30, 500, 31, INK);
    });

    const rulingPixels = findRulingPixels(enhancement.image);

    expect(countRulingPixels(rulingPixels)).toBe(400);
  });

  it('counts two separate long runs in one column on their own', () => {
    // The start of a vertical run is forgotten when it ends, so the next run in the same column starts fresh.
    const enhancement = enhancementWith(64, 800, (image) => {
      fillRect(image, 40, 0, 41, 340, INK);
      fillRect(image, 40, 400, 41, 740, INK);
    });

    const rulingPixels = findRulingPixels(enhancement.image);

    expect(countRulingPixels(rulingPixels)).toBe(680);
  });

  it('does not count a line one pixel shorter than the minimum length', () => {
    // A letter stroke this short must stay text: a 96 px limit made a big letter's stroke a ruling.
    const enhancement = enhancementWith(64, 400, (image) => {
      fillRect(image, 40, 0, 41, RULING_MINIMUM_LENGTH - 1, INK);
    });

    const rulingPixels = findRulingPixels(enhancement.image);

    expect(countRulingPixels(rulingPixels)).toBe(0);
  });

  it('does not count a band thicker than the maximum thickness as a ruling', () => {
    // A band of 4 rows is a shape or a photo edge, not a thin rule, even though it is long enough.
    const bandThickness = RULING_MAXIMUM_THICKNESS + 1;
    const enhancement = enhancementWith(400, 200, (image) => {
      fillRect(image, 0, 100, 400, 100 + bandThickness, INK);
    });

    const rulingPixels = findRulingPixels(enhancement.image);

    expect(countRulingPixels(rulingPixels)).toBe(0);
  });

  it('does not count a few thin pixels inside a long thick run as a ruling', () => {
    // The band is 6 rows thick across 400 px. Where three columns are thin, only two rows of ink remain,
    // and a run of 3 thin pixels is far shorter than a ruling. The edge of a stripe next to text looks like this.
    const enhancement = enhancementWith(500, 64, (image) => {
      fillRect(image, 0, 20, 400, 26, INK);
      fillRect(image, 100, 21, 103, 25, WHITE);
    });

    const rulingPixels = findRulingPixels(enhancement.image);

    expect(countRulingPixels(rulingPixels)).toBe(0);
  });

  it('keeps the tile of a 150 px letter stroke weak, because the stroke is text', () => {
    // The stroke of a big letter like "l" is straight and thin, but it is far shorter than a rule.
    // A 96 px limit would make it a ruling and switch its tile off.
    const enhancement = enhancementWith(64, 400, (image) => {
      fillRect(image, 40, 100, 41, 250, INK);
    });
    const rulingPixels = findRulingPixels(enhancement.image);

    const weakTiles = withoutRulingTiles(enhancement, rulingPixels, false);

    expect(countRulingPixels(rulingPixels)).toBe(0);
    expect(isTileWeak(weakTiles, 2, 6)).toBe(true);
  });
});

describe('tiles without text', () => {
  it('switches off a tile that holds only a ruling', () => {
    const enhancement = enhancementWith(64, 400, (image) => {
      fillRect(image, 40, 0, 41, 400, INK);
    });
    const rulingPixels = findRulingPixels(enhancement.image);

    const weakTiles = withoutRulingTiles(enhancement, rulingPixels, false);

    // The line sits in tile column 2 (pixels 32 to 47), so that column is switched off on every row.
    expect(isTileWeak(weakTiles, 2, 0)).toBe(false);
    expect(isTileWeak(weakTiles, 2, 10)).toBe(false);
  });

  it('keeps a tile weak when one pixel of text sits beside a ruling', () => {
    // The single pixel is not long enough to be a ruling, so it is text and the tile must be read.
    const enhancement = enhancementWith(64, 400, (image) => {
      fillRect(image, 40, 0, 41, 400, INK);
      fillRect(image, 42, 5, 43, 6, INK);
    });
    const rulingPixels = findRulingPixels(enhancement.image);

    const weakTiles = withoutRulingTiles(enhancement, rulingPixels, false);

    expect(isTileWeak(weakTiles, 2, 0)).toBe(true);
    expect(isTileWeak(weakTiles, 2, 10)).toBe(false);
  });

  it('switches off a weak tile without any ink only when the caller allows it', () => {
    // Dropping empty tiles moves the edges of an area, so it is allowed only for tall areas.
    const enhancement = enhancementWith(64, 64, () => {});
    const rulingPixels = findRulingPixels(enhancement.image);

    expect(countWeakTiles(withoutRulingTiles(enhancement, rulingPixels, false))).toBe(16);
    expect(countWeakTiles(withoutRulingTiles(enhancement, rulingPixels, true))).toBe(0);
  });

  it('does not change the picture', () => {
    const enhancement = enhancementWith(64, 400, (image) => {
      fillRect(image, 40, 0, 41, 400, INK);
      fillRect(image, 42, 5, 43, 6, INK);
    });
    const pixelsBefore = Buffer.from(enhancement.image.pixels);
    const rulingPixels = findRulingPixels(enhancement.image);

    withoutRulingTiles(enhancement, rulingPixels, true);

    // OCR still reads the picture with its lines: only the list of areas changes.
    expect(enhancement.image.pixels.equals(pixelsBefore)).toBe(true);
  });
});

function countWeakTiles(weakTiles: WeakTileMap): number {
  let count = 0;
  for (const flag of weakTiles.isWeak) {
    count += flag;
  }
  return count;
}
