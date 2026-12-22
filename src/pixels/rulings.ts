import type { EnhancedScreenshot, WeakTileMap } from './enhance.js';
import type { RgbImage } from './rgb-image.js';
import { BYTES_PER_PIXEL, pixelOffset } from './rgb-image.js';
import { TILE_SIZE } from './tile-backgrounds.js';

// A ruling is a straight line much longer than any letter stroke: a page border, a rule under a table,
// a strike through text. Rulings link faint tiles across the whole page. One long line of weak tiles
// then becomes one OCR area as tall as the page, and one worker reads it alone.
//
// A line has to be at least this long to count as a ruling. Letters are shorter, even big ones with
// 100 to 200 px strokes, so their straight strokes are never rulings. A shorter limit (96 px) dropped
// a tile that held only the 120 px stroke of a big letter "l": the stroke looked like a ruling.
export const RULING_MINIMUM_LENGTH = 320;

// Thicker strokes are not rulings: they are text, shapes or photo edges.
export const RULING_MAXIMUM_THICKNESS = 3;

const WHITE_VALUE = 255;

// Marks the value of a column with no vertical run of ink in progress.
const NO_RUN = -1;

// The enhanced picture as one flag per pixel (1 for ink) next to its size. The checks ask about the same
// pixel many times, and reading one byte is cheaper than reading the three colour bytes each time.
interface InkPicture {
  readonly width: number;
  readonly height: number;
  readonly inkMask: Uint8Array;
}

// Builds the ink mask in one pass. Enhanced pixels that are not white are ink. Only stretched faint
// content is not white: visible content was erased, so it is white here as well.
function createInkPicture(enhanced: RgbImage): InkPicture {
  const pixelCount = enhanced.width * enhanced.height;
  const inkMask = new Uint8Array(pixelCount);
  for (let index = 0; index < pixelCount; index++) {
    const redValue = enhanced.pixels[index * BYTES_PER_PIXEL] ?? WHITE_VALUE;
    inkMask[index] = redValue === WHITE_VALUE ? 0 : 1;
  }
  return { width: enhanced.width, height: enhanced.height, inkMask };
}

// How many ink pixels lie in one straight line through (column, row), counting the pixel itself. The
// count stops one step past the maximum thickness: that is enough to tell thin from thick.
function inkThicknessAt(
  picture: InkPicture,
  column: number,
  row: number,
  columnStep: number,
  rowStep: number,
): number {
  let thickness = 1;
  for (const direction of [-1, 1]) {
    for (let distance = 1; distance <= RULING_MAXIMUM_THICKNESS; distance++) {
      const targetColumn = column + direction * distance * columnStep;
      const targetRow = row + direction * distance * rowStep;
      if (
        targetColumn < 0 ||
        targetColumn >= picture.width ||
        targetRow < 0 ||
        targetRow >= picture.height ||
        picture.inkMask[targetRow * picture.width + targetColumn] !== 1
      ) {
        break;
      }
      thickness++;
    }
  }
  return thickness;
}

// Marks the thin pixels of one run of ink. The run has `count` pixels, numbered from 0; isThinAt tells
// whether a pixel is thin and indexAt gives its place in rulingPixels.
//
// The run is a ruling only when its thin pixels alone are at least RULING_MINIMUM_LENGTH long. Without
// this, a long run of thick ink with a few thin pixels, such as a stripe edge next to text, would count
// as a line. Its few thin pixels would then be erased from the OCR input, and the words there were lost.
// The pixels are counted first and marked second, so no pixel is marked and later unmarked.
function markThinPixelsOfRun(
  rulingPixels: Uint8Array,
  count: number,
  isThinAt: (position: number) => boolean,
  indexAt: (position: number) => number,
): void {
  let thinCount = 0;
  for (let position = 0; position < count; position++) {
    if (isThinAt(position)) {
      thinCount++;
    }
  }
  if (thinCount < RULING_MINIMUM_LENGTH) {
    return;
  }
  for (let position = 0; position < count; position++) {
    if (isThinAt(position)) {
      rulingPixels[indexAt(position)] = 1;
    }
  }
}

// Marks one horizontal run of ink: columns from startColumn up to endColumn, in one row.
function markHorizontalRun(
  picture: InkPicture,
  rulingPixels: Uint8Array,
  row: number,
  startColumn: number,
  endColumn: number,
): void {
  if (endColumn - startColumn < RULING_MINIMUM_LENGTH) {
    return;
  }
  // Thickness is measured across the line, which is vertical for a horizontal run.
  markThinPixelsOfRun(
    rulingPixels,
    endColumn - startColumn,
    (position) =>
      inkThicknessAt(picture, startColumn + position, row, 0, 1) <= RULING_MAXIMUM_THICKNESS,
    (position) => row * picture.width + startColumn + position,
  );
}

// The same for one vertical run: rows from startRow up to endRow, in one column.
function markVerticalRun(
  picture: InkPicture,
  rulingPixels: Uint8Array,
  column: number,
  startRow: number,
  endRow: number,
): void {
  if (endRow - startRow < RULING_MINIMUM_LENGTH) {
    return;
  }
  markThinPixelsOfRun(
    rulingPixels,
    endRow - startRow,
    (position) =>
      inkThicknessAt(picture, column, startRow + position, 1, 0) <= RULING_MAXIMUM_THICKNESS,
    (position) => (startRow + position) * picture.width + column,
  );
}

// Finds the horizontal runs in one row. The row is read from left to right, which keeps the memory
// access in order.
function markHorizontalRunsInRow(picture: InkPicture, rulingPixels: Uint8Array, row: number): void {
  let runStart = NO_RUN;
  for (let column = 0; column <= picture.width; column++) {
    const isInkHere = column < picture.width && picture.inkMask[row * picture.width + column] === 1;
    if (isInkHere && runStart === NO_RUN) {
      runStart = column;
    } else if (!isInkHere && runStart !== NO_RUN) {
      markHorizontalRun(picture, rulingPixels, row, runStart, column);
      runStart = NO_RUN;
    }
  }
}

// One flag per pixel of the enhanced picture: 1 when the pixel is a thin part of a long straight line.
// The picture is read once, row by row. Vertical runs are not searched column by column, because that
// jumps across the whole picture for every pixel. Instead each column remembers where its current run
// of ink started, and the run is checked when it ends.
export function findRulingPixels(enhanced: RgbImage): Uint8Array {
  const picture = createInkPicture(enhanced);
  const rulingPixels = new Uint8Array(picture.width * picture.height);
  const verticalRunStarts = new Int32Array(picture.width).fill(NO_RUN);
  for (let row = 0; row < picture.height; row++) {
    markHorizontalRunsInRow(picture, rulingPixels, row);
    for (let column = 0; column < picture.width; column++) {
      const isInkHere = picture.inkMask[row * picture.width + column] === 1;
      const runStart = verticalRunStarts[column] ?? NO_RUN;
      if (isInkHere && runStart === NO_RUN) {
        verticalRunStarts[column] = row;
      } else if (!isInkHere && runStart !== NO_RUN) {
        markVerticalRun(picture, rulingPixels, column, runStart, row);
        verticalRunStarts[column] = NO_RUN;
      }
    }
  }
  // A run that reaches the bottom edge ends there.
  for (let column = 0; column < picture.width; column++) {
    const runStart = verticalRunStarts[column] ?? NO_RUN;
    if (runStart !== NO_RUN) {
      markVerticalRun(picture, rulingPixels, column, runStart, picture.height);
    }
  }
  return rulingPixels;
}

// Switches off the weak tiles whose faint content is only rulings. A tile stays weak as soon as one of
// its ink pixels is not part of a ruling, so text that is struck or underlined keeps its tiles. The
// picture itself is not changed: OCR still sees the lines, only the list of areas leaves them out.
//
// A weak tile without any ink is switched off only when switchOffEmptyTiles is set. Such a tile is
// empty in the enhanced picture, so OCR has nothing to read there. But switching it off shrinks the
// edges of the area, and OCR reads a faint phrase differently on another crop edge, so the caller
// asks for it only where the area must be cut.
export function withoutRulingTiles(
  enhancement: EnhancedScreenshot,
  rulingPixels: Uint8Array,
  switchOffEmptyTiles: boolean,
): WeakTileMap {
  const { weakTiles } = enhancement;
  const enhanced = enhancement.image;
  const isWeak = new Uint8Array(weakTiles.isWeak);
  for (let row = 0; row < weakTiles.tilesDown; row++) {
    for (let column = 0; column < weakTiles.tilesAcross; column++) {
      const tileIndex = row * weakTiles.tilesAcross + column;
      if (isWeak[tileIndex] !== 1) {
        continue;
      }
      if (isTileWithoutText(enhanced, rulingPixels, column, row, switchOffEmptyTiles)) {
        isWeak[tileIndex] = 0;
      }
    }
  }
  return { ...weakTiles, isWeak };
}

// True when every ink pixel of the tile is a ruling. A tile with no ink at all counts only when the
// caller allows it to be switched off.
function isTileWithoutText(
  enhanced: RgbImage,
  rulingPixels: Uint8Array,
  tileColumn: number,
  tileRow: number,
  switchOffEmptyTiles: boolean,
): boolean {
  let hasInk = false;
  const lastRow = Math.min(enhanced.height, (tileRow + 1) * TILE_SIZE);
  const lastColumn = Math.min(enhanced.width, (tileColumn + 1) * TILE_SIZE);
  for (let row = tileRow * TILE_SIZE; row < lastRow; row++) {
    for (let column = tileColumn * TILE_SIZE; column < lastColumn; column++) {
      const redValue = enhanced.pixels[pixelOffset(enhanced, column, row)] ?? WHITE_VALUE;
      if (redValue === WHITE_VALUE) {
        continue;
      }
      if (rulingPixels[row * enhanced.width + column] !== 1) {
        return false;
      }
      hasInk = true;
    }
  }
  return hasInk || switchOffEmptyTiles;
}
