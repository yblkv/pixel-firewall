import type { EnhancedScreenshot, WeakTileMap } from './enhance.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { pixelOffset, rectHeight } from './rgb-image.js';
import { withoutRulingTiles } from './rulings.js';
import { TILE_SIZE } from './tile-backgrounds.js';
import { findWeakRegions } from './weak-regions.js';

// An OCR area taller than this is cut into pieces. One tall area is read by one worker while the other
// workers wait, so cutting lets several workers read the page at the same time.
export const MAXIMUM_OCR_AREA_HEIGHT = 2000;

// A cut is made in the middle of this many blank rows in a row. Letters are never separated by a gap
// this tall, so a cut here cannot split a word.
export const MINIMUM_BLANK_ROWS_FOR_CUT = 12;

const WHITE_VALUE = 255;

// The OCR areas. A short area changes only when some of its tiles hold nothing but rulings: then the
// lines no longer join it to the rest of the page. Any other short area is passed through unchanged,
// so OCR reads it exactly as before. A tall area is also rebuilt without its empty tiles, and the
// result is cut at blank rows. The empty tiles are left out only for tall areas, because dropping them
// moves the edges of an area and OCR reads a faint phrase differently on another edge.
export function buildOcrAreas(
  enhancement: EnhancedScreenshot,
  rulingPixels: Uint8Array,
  regions: readonly Rect[],
  width: number,
  height: number,
): Rect[] {
  const withoutRulingLines = withoutRulingTiles(enhancement, rulingPixels, false);
  const withoutRulingLinesAndEmptyTiles = withoutRulingTiles(enhancement, rulingPixels, true);
  return regions.flatMap((area) => {
    if (rectHeight(area) <= MAXIMUM_OCR_AREA_HEIGHT) {
      // An area that holds only rulings has nothing for OCR to read, so it is dropped entirely.
      if (!holdsTextInk(enhancement.image, rulingPixels, area)) {
        return [];
      }
      const shortAreaTiles = keepTilesInside(withoutRulingLines, area);
      if (
        countWeakTiles(shortAreaTiles) ===
        countWeakTiles(keepTilesInside(enhancement.weakTiles, area))
      ) {
        return [area];
      }
      return findWeakRegions(shortAreaTiles, width, height);
    }
    const innerAreas = findWeakRegions(
      keepTilesInside(withoutRulingLinesAndEmptyTiles, area),
      width,
      height,
    );
    return innerAreas.flatMap((innerArea) =>
      rectHeight(innerArea) > MAXIMUM_OCR_AREA_HEIGHT
        ? splitArea(enhancement.image, rulingPixels, innerArea)
        : [innerArea],
    );
  });
}

function countWeakTiles(weakTiles: WeakTileMap): number {
  let count = 0;
  for (const flag of weakTiles.isWeak) {
    count += flag;
  }
  return count;
}

// Copies the weak tiles, keeping only the ones inside the given area. Tiles outside it are switched off.
function keepTilesInside(weakTiles: WeakTileMap, area: Rect): WeakTileMap {
  const isWeak = new Uint8Array(weakTiles.isWeak.length);
  const firstColumn = Math.floor(area.left / TILE_SIZE);
  const lastColumn = Math.min(weakTiles.tilesAcross, Math.ceil(area.right / TILE_SIZE));
  const firstRow = Math.floor(area.top / TILE_SIZE);
  const lastRow = Math.min(weakTiles.tilesDown, Math.ceil(area.bottom / TILE_SIZE));
  for (let row = firstRow; row < lastRow; row++) {
    for (let column = firstColumn; column < lastColumn; column++) {
      const tileIndex = row * weakTiles.tilesAcross + column;
      isWeak[tileIndex] = weakTiles.isWeak[tileIndex] ?? 0;
    }
  }
  return { ...weakTiles, isWeak };
}

// Marks the rows of the area that hold no text. A row is blank when every faint pixel in it is part of a
// ruling: the enhanced picture still shows the rulings, but a cut through them splits no letter. The
// enhanced picture is white wherever there is no faint content.
function findBlankRows(image: RgbImage, rulingPixels: Uint8Array, area: Rect): Uint8Array {
  const blankRows = new Uint8Array(area.bottom - area.top);
  for (let row = area.top; row < area.bottom; row++) {
    let isBlank = true;
    for (let column = area.left; column < area.right && isBlank; column++) {
      if (isInk(image, column, row) && rulingPixels[row * image.width + column] !== 1) {
        isBlank = false;
      }
    }
    blankRows[row - area.top] = isBlank ? 1 : 0;
  }
  return blankRows;
}

function isInk(image: RgbImage, column: number, row: number): boolean {
  return (image.pixels[pixelOffset(image, column, row)] ?? WHITE_VALUE) !== WHITE_VALUE;
}

// True when the area has at least one ink pixel that is not part of a ruling.
function holdsTextInk(image: RgbImage, rulingPixels: Uint8Array, area: Rect): boolean {
  for (let row = area.top; row < area.bottom; row++) {
    for (let column = area.left; column < area.right; column++) {
      if (isInk(image, column, row) && rulingPixels[row * image.width + column] !== 1) {
        return true;
      }
    }
  }
  return false;
}

// The lowest row at which a cut can be made, looking from the bottom of the window up to pieceTop.
// The cut sits in the middle of a run of blank rows. Returns null when no such run exists.
function findCutRow(
  blankRows: Uint8Array,
  area: Rect,
  pieceTop: number,
  windowBottom: number,
): number | null {
  const halfRun = MINIMUM_BLANK_ROWS_FOR_CUT / 2;
  for (let cutRow = windowBottom; cutRow > pieceTop; cutRow--) {
    if (cutRow - halfRun < pieceTop || cutRow + halfRun > area.bottom) {
      continue;
    }
    let isRunBlank = true;
    for (let row = cutRow - halfRun; row < cutRow + halfRun && isRunBlank; row++) {
      if (blankRows[row - area.top] !== 1) {
        isRunBlank = false;
      }
    }
    if (isRunBlank) {
      return cutRow;
    }
  }
  return null;
}

// Cuts one area into pieces no taller than the maximum, where the cuts allow it. An area without a
// blank run that is tall enough stays whole: cutting through a letter is worse than a slow read.
function splitArea(image: RgbImage, rulingPixels: Uint8Array, area: Rect): Rect[] {
  const blankRows = findBlankRows(image, rulingPixels, area);
  const pieces: Rect[] = [];
  let pieceTop = area.top;
  while (area.bottom - pieceTop > MAXIMUM_OCR_AREA_HEIGHT) {
    const cutRow = findCutRow(blankRows, area, pieceTop, pieceTop + MAXIMUM_OCR_AREA_HEIGHT);
    if (cutRow === null) {
      break;
    }
    pieces.push({ left: area.left, top: pieceTop, right: area.right, bottom: cutRow });
    pieceTop = cutRow;
  }
  pieces.push({ left: area.left, top: pieceTop, right: area.right, bottom: area.bottom });
  return pieces;
}
