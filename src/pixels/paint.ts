import type { RgbColor } from '../color/rgb.js';
import { isIndistinguishable } from '../color/visibility.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { intersectRects, isEmptyRect, pixelOffset, readPixel } from './rgb-image.js';
import type { TileBackgrounds } from './tile-backgrounds.js';
import { TILE_SIZE, tileRectOf } from './tile-backgrounds.js';

// Packs a colour into one number, so that the verdicts for one tile can be cached in a Map.
function packColor(color: RgbColor): number {
  return (color.red << 16) | (color.green << 8) | color.blue;
}

// True when the target pixel already has the background colour, for example because an overlapping
// area painted it earlier. Such a pixel is neither painted again nor counted twice.
function hasColorAt(target: Buffer, offset: number, color: RgbColor): boolean {
  return (
    target[offset] === color.red &&
    target[offset + 1] === color.green &&
    target[offset + 2] === color.blue
  );
}

// Paints over the pixels of `area` that are indistinguishable from their local background. Each
// pixel is compared with the background of its own tile. Visible pixels are never changed.
// `source` is the untouched image the decisions are made on; `target` is the copy that gets painted.
// Returns how many pixels changed colour.
export function paintIndistinguishablePixels(
  source: RgbImage,
  target: Buffer,
  area: Rect,
  backgrounds: TileBackgrounds,
): number {
  if (isEmptyRect(area)) {
    return 0;
  }
  let changedPixelCount = 0;
  const firstTileColumn = Math.floor(area.left / TILE_SIZE);
  const lastTileColumn = Math.floor((area.right - 1) / TILE_SIZE);
  const firstTileRow = Math.floor(area.top / TILE_SIZE);
  const lastTileRow = Math.floor((area.bottom - 1) / TILE_SIZE);
  for (let tileRow = firstTileRow; tileRow <= lastTileRow; tileRow++) {
    for (let tileColumn = firstTileColumn; tileColumn <= lastTileColumn; tileColumn++) {
      const tileArea = intersectRects(tileRectOf(tileColumn, tileRow, source), area);
      if (isEmptyRect(tileArea)) {
        continue;
      }
      const background = backgrounds.backgroundOf(tileColumn, tileRow);
      // Most pixels repeat a few colours, so the verdict is computed once per colour and tile.
      const verdicts = new Map<number, boolean>();
      for (let row = tileArea.top; row < tileArea.bottom; row++) {
        for (let column = tileArea.left; column < tileArea.right; column++) {
          const color = readPixel(source, column, row);
          const colorPacked = packColor(color);
          let isFaint = verdicts.get(colorPacked);
          if (isFaint === undefined) {
            isFaint = isIndistinguishable(color, background);
            verdicts.set(colorPacked, isFaint);
          }
          const offset = pixelOffset(source, column, row);
          if (!isFaint || hasColorAt(target, offset, background)) {
            continue;
          }
          target[offset] = background.red;
          target[offset + 1] = background.green;
          target[offset + 2] = background.blue;
          changedPixelCount++;
        }
      }
    }
  }
  return changedPixelCount;
}
