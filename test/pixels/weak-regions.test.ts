import { describe, expect, it } from 'vitest';
import type { WeakTileMap } from '../../src/pixels/enhance.js';
import { TILE_SIZE } from '../../src/pixels/tile-backgrounds.js';
import { findWeakRegions, OCR_CROP_MARGIN } from '../../src/pixels/weak-regions.js';

// Builds a tile map from the list of weak tile positions (column, row).
function weakTilesAt(
  tilesAcross: number,
  tilesDown: number,
  weakPositions: [number, number][],
): WeakTileMap {
  const isWeak = new Uint8Array(tilesAcross * tilesDown);
  for (const [column, row] of weakPositions) {
    isWeak[row * tilesAcross + column] = 1;
  }
  return { tilesAcross, tilesDown, isWeak };
}

describe('findWeakRegions', () => {
  it('returns nothing when no tile is weak (OCR is then skipped)', () => {
    const regions = findWeakRegions(weakTilesAt(4, 4, []), 64, 64);
    expect(regions).toEqual([]);
  });

  it('joins diagonally touching weak tiles into one region with a margin', () => {
    const regions = findWeakRegions(
      weakTilesAt(4, 4, [
        [1, 1],
        [2, 2],
      ]),
      64,
      64,
    );

    expect(regions).toEqual([
      {
        left: TILE_SIZE - OCR_CROP_MARGIN,
        top: TILE_SIZE - OCR_CROP_MARGIN,
        right: 3 * TILE_SIZE + OCR_CROP_MARGIN,
        bottom: 3 * TILE_SIZE + OCR_CROP_MARGIN,
      },
    ]);
  });

  it('keeps separate weak areas as separate regions', () => {
    const regions = findWeakRegions(
      weakTilesAt(10, 1, [
        [0, 0],
        [9, 0],
      ]),
      160,
      16,
    );

    expect(regions).toHaveLength(2);
  });

  it('merges two regions whose margins overlap', () => {
    // Tiles 0 and 2 are one tile apart. Their margins of 16 px meet in the middle, so OCR reads
    // the area once instead of reading the words in the overlap twice.
    const regions = findWeakRegions(
      weakTilesAt(3, 1, [
        [0, 0],
        [2, 0],
      ]),
      48,
      16,
    );

    expect(regions).toHaveLength(1);
    expect(regions[0]?.right).toBe(48);
  });

  it('clips regions to the image edges', () => {
    const regions = findWeakRegions(weakTilesAt(1, 1, [[0, 0]]), 5, 7);

    expect(regions).toEqual([{ left: 0, top: 0, right: 5, bottom: 7 }]);
  });
});
