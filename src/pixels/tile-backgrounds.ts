import type { RgbColor } from '../color/rgb.js';
import { findMostFrequentColor } from './region-colors.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { clipRect, growRect } from './rgb-image.js';

// The image is split into square tiles. Each tile gets its own background colour, so a page with
// a gradient or a photo is judged locally, not against one colour for the whole picture.
export const TILE_SIZE = 16;

// The background of a tile is measured on the tile plus this margin around it. Text is smaller
// than the margin, so the most frequent colour there is the real background, not the text.
export const NEIGHBOURHOOD_MARGIN = 16;

export interface TileBackgrounds {
  readonly tilesAcross: number;
  readonly tilesDown: number;
  backgroundOf(column: number, row: number): RgbColor;
}

// The rectangle of one tile, cut at the image edges.
export function tileRectOf(column: number, row: number, image: RgbImage): Rect {
  return clipRect(
    {
      left: column * TILE_SIZE,
      top: row * TILE_SIZE,
      right: (column + 1) * TILE_SIZE,
      bottom: (row + 1) * TILE_SIZE,
    },
    image.width,
    image.height,
  );
}

// Backgrounds are computed on first request and remembered. Most tiles are never asked for when the
// page has no faint content, so this saves time on the common case.
export function createTileBackgrounds(image: RgbImage): TileBackgrounds {
  const tilesAcross = Math.ceil(image.width / TILE_SIZE);
  const tilesDown = Math.ceil(image.height / TILE_SIZE);
  const cache = new Map<number, RgbColor>();
  return {
    tilesAcross,
    tilesDown,
    backgroundOf(column: number, row: number): RgbColor {
      const key = row * tilesAcross + column;
      const cached = cache.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const neighbourhood = clipRect(
        growRect(tileRectOf(column, row, image), NEIGHBOURHOOD_MARGIN),
        image.width,
        image.height,
      );
      const background = findMostFrequentColor(image, neighbourhood);
      cache.set(key, background);
      return background;
    },
  };
}
