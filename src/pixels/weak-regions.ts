import type { WeakTileMap } from './enhance.js';
import type { Rect } from './rgb-image.js';
import { clipRect, growRect, rectsOverlap, unionRects } from './rgb-image.js';
import { TILE_SIZE } from './tile-backgrounds.js';

// OCR gets a little more than the weak tiles, so that letters cut by the tile border are whole.
export const OCR_CROP_MARGIN = 16;

// Joins rectangles that touch or overlap, until no two of them overlap. OCR then runs once per
// joined area and no word is read twice.
function mergeOverlappingRects(rects: readonly Rect[]): Rect[] {
  let merged = [...rects];
  let didMerge = true;
  while (didMerge) {
    didMerge = false;
    const next: Rect[] = [];
    for (const rect of merged) {
      const overlapIndex = next.findIndex((existing) => rectsOverlap(existing, rect));
      if (overlapIndex === -1) {
        next.push(rect);
      } else {
        next[overlapIndex] = unionRects(next[overlapIndex] ?? rect, rect);
        didMerge = true;
      }
    }
    merged = next;
  }
  return merged;
}

// Groups the flagged tiles that touch each other (diagonal touch counts) and returns the tile-aligned
// rectangle of each group, clipped to the picture. Groups are found with a simple flood fill.
export function findTileGroups(weakTiles: WeakTileMap, width: number, height: number): Rect[] {
  const visited = new Uint8Array(weakTiles.isWeak.length);
  const regions: Rect[] = [];
  for (let startRow = 0; startRow < weakTiles.tilesDown; startRow++) {
    for (let startColumn = 0; startColumn < weakTiles.tilesAcross; startColumn++) {
      const startIndex = startRow * weakTiles.tilesAcross + startColumn;
      if (weakTiles.isWeak[startIndex] !== 1 || visited[startIndex] === 1) {
        continue;
      }
      let minimumColumn = startColumn;
      let maximumColumn = startColumn;
      let minimumRow = startRow;
      let maximumRow = startRow;
      const pendingTiles: number[] = [startIndex];
      visited[startIndex] = 1;
      while (pendingTiles.length > 0) {
        const index = pendingTiles.pop() ?? 0;
        const column = index % weakTiles.tilesAcross;
        const row = Math.floor(index / weakTiles.tilesAcross);
        minimumColumn = Math.min(minimumColumn, column);
        maximumColumn = Math.max(maximumColumn, column);
        minimumRow = Math.min(minimumRow, row);
        maximumRow = Math.max(maximumRow, row);
        for (let rowShift = -1; rowShift <= 1; rowShift++) {
          for (let columnShift = -1; columnShift <= 1; columnShift++) {
            const neighbourRow = row + rowShift;
            const neighbourColumn = column + columnShift;
            if (
              neighbourRow < 0 ||
              neighbourRow >= weakTiles.tilesDown ||
              neighbourColumn < 0 ||
              neighbourColumn >= weakTiles.tilesAcross
            ) {
              continue;
            }
            const neighbourIndex = neighbourRow * weakTiles.tilesAcross + neighbourColumn;
            if (weakTiles.isWeak[neighbourIndex] === 1 && visited[neighbourIndex] !== 1) {
              visited[neighbourIndex] = 1;
              pendingTiles.push(neighbourIndex);
            }
          }
        }
      }
      const groupRect = {
        left: minimumColumn * TILE_SIZE,
        top: minimumRow * TILE_SIZE,
        right: (maximumColumn + 1) * TILE_SIZE,
        bottom: (maximumRow + 1) * TILE_SIZE,
      };
      regions.push(clipRect(groupRect, width, height));
    }
  }
  return regions;
}

// Areas for OCR: each group of weak tiles with a margin, merged where the margins overlap.
export function findWeakRegions(weakTiles: WeakTileMap, width: number, height: number): Rect[] {
  const paddedRegions = findTileGroups(weakTiles, width, height).map((groupRect) =>
    clipRect(growRect(groupRect, OCR_CROP_MARGIN), width, height),
  );
  return mergeOverlappingRects(paddedRegions);
}
