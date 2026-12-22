import type { RgbColor } from '../color/rgb.js';
import { isIndistinguishable } from '../color/visibility.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { BYTES_PER_PIXEL, clipRect, growRect, pixelOffset } from './rgb-image.js';
import type { TileBackgrounds } from './tile-backgrounds.js';
import { NEIGHBOURHOOD_MARGIN, tileRectOf } from './tile-backgrounds.js';

// A pixel is visible content (text, a picture, a button) when the colour module says a person can tell
// it from the tile background. Such pixels are erased before the faint content is looked at. The same
// rule decides the words later, so a colour counts as "faint" for OCR and for the finding alike.

// Anti-aliased edges of visible text differ only a little from the background, so they look like
// faint noise. The erased area grows by this many pixels to swallow those edges.
export const VISIBLE_ERASE_RADIUS = 2;

// Differences below this are rounding noise (JPEG, gradients, dithering), not text. They are dropped.
// A tile counts as weak only when a stronger faint difference is left in it.
export const FAINT_NOISE_FLOOR = 4;

const WHITE_VALUE = 255;

// Share of paper a tile needs before its faint content is read as text. Measured on real pages, the
// faint tiles of text were at least 0.42 paper (faint stripes), while the faint tiles of photos were
// mostly below 0.3. The limit sits low on purpose: a missed text is worse than a word that OCR must
// check later and that the word rules then reject.
export const MINIMUM_PAPER_SHARE = 0.35;

// One flag per tile: 1 when the tile holds faint content that OCR should read, 0 when it does not.
export interface WeakTileMap {
  readonly tilesAcross: number;
  readonly tilesDown: number;
  readonly isWeak: Uint8Array;
}

export interface EnhancedScreenshot {
  // White picture where faint content is stretched to black. Visible content is left out.
  readonly image: RgbImage;
  readonly weakTiles: WeakTileMap;
  // One flag per pixel of the original picture: 1 when the pixel is visible content or lies within
  // VISIBLE_ERASE_RADIUS of it. Such pixels are not faint text, so they must not give a word its colour.
  readonly erasedPixels: Uint8Array;
  // Tiles with faint content that is not text on paper. OCR does not read them.
  readonly texturedTiles: WeakTileMap;
}

// Packs a colour into one number so that the same colour can be looked up quickly.
function packColor(red: number, green: number, blue: number): number {
  return (red << 16) | (green << 8) | blue;
}

// Marks every pixel within `radius` of a marked pixel (a square neighbourhood).
function growMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const grown = new Uint8Array(mask.length);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      if (mask[row * width + column] !== 1) {
        continue;
      }
      for (let rowShift = -radius; rowShift <= radius; rowShift++) {
        for (let columnShift = -radius; columnShift <= radius; columnShift++) {
          const targetRow = row + rowShift;
          const targetColumn = column + columnShift;
          if (targetRow >= 0 && targetRow < height && targetColumn >= 0 && targetColumn < width) {
            grown[targetRow * width + targetColumn] = 1;
          }
        }
      }
    }
  }
  return grown;
}

// Whether a colour is visible on the background. Colours repeat a lot inside a tile, so each distinct
// colour is checked once per tile instead of once per pixel.
function createVisibilityCheck(
  background: RgbColor,
): (red: number, green: number, blue: number) => boolean {
  const verdicts = new Map<number, boolean>();
  return (red, green, blue) => {
    const packed = packColor(red, green, blue);
    const known = verdicts.get(packed);
    if (known !== undefined) {
      return known;
    }
    const isVisibleColor = !isIndistinguishable({ red, green, blue }, background);
    verdicts.set(packed, isVisibleColor);
    return isVisibleColor;
  };
}

// What a tile holds: nothing faint, faint text OCR should read, or faint content in a texture (a
// photo or a busy pattern) that OCR cannot read as text.
type TileKind = 'clean' | 'faint' | 'textured';

// Works on one tile. The background and the stretch come from the neighbourhood (tile plus margin),
// but only the tile's own pixels are written. Returns what the tile holds.
function enhanceTile(
  image: RgbImage,
  enhanced: RgbImage,
  erasedPixels: Uint8Array,
  tile: Rect,
  neighbourhood: Rect,
  background: RgbColor,
): { readonly kind: TileKind; readonly paperShare: number } {
  const areaWidth = neighbourhood.right - neighbourhood.left;
  const areaHeight = neighbourhood.bottom - neighbourhood.top;
  const areaSize = areaWidth * areaHeight;
  const isVisibleColor = createVisibilityCheck(background);
  // The largest channel difference from the background, for every pixel of the neighbourhood.
  const differences = new Uint8Array(areaSize);
  const isVisible = new Uint8Array(areaSize);
  for (let row = 0; row < areaHeight; row++) {
    for (let column = 0; column < areaWidth; column++) {
      const offset = pixelOffset(image, neighbourhood.left + column, neighbourhood.top + row);
      const red = image.pixels[offset] ?? 0;
      const green = image.pixels[offset + 1] ?? 0;
      const blue = image.pixels[offset + 2] ?? 0;
      const largestDifference = Math.max(
        Math.abs(red - background.red),
        Math.abs(green - background.green),
        Math.abs(blue - background.blue),
      );
      const areaIndex = row * areaWidth + column;
      differences[areaIndex] = largestDifference;
      // Rounding noise is never visible content: it is ignored anyway, and checking it is wasted work.
      if (largestDifference >= FAINT_NOISE_FLOOR && isVisibleColor(red, green, blue)) {
        isVisible[areaIndex] = 1;
      }
    }
  }

  const isErased = growMask(isVisible, areaWidth, areaHeight, VISIBLE_ERASE_RADIUS);
  // Only the tile's own pixels are recorded: each pixel belongs to exactly one tile.
  for (let row = tile.top; row < tile.bottom; row++) {
    for (let column = tile.left; column < tile.right; column++) {
      const areaIndex = (row - neighbourhood.top) * areaWidth + (column - neighbourhood.left);
      erasedPixels[row * image.width + column] = isErased[areaIndex] ?? 0;
    }
  }

  // The strongest faint difference that is left decides the stretch. Erased pixels are not counted.
  // The paper share counts the same pixels: those that match the background within the noise floor.
  let strongestFaint = 0;
  let remainingCount = 0;
  let paperCount = 0;
  for (let areaIndex = 0; areaIndex < areaSize; areaIndex++) {
    if (isErased[areaIndex] === 1) {
      continue;
    }
    const difference = differences[areaIndex] ?? 0;
    remainingCount++;
    if (difference < FAINT_NOISE_FLOOR) {
      paperCount++;
    } else if (difference > strongestFaint) {
      strongestFaint = difference;
    }
  }
  const paperShare = remainingCount === 0 ? 1 : paperCount / remainingCount;
  if (strongestFaint === 0) {
    return { kind: 'clean', paperShare };
  }
  // Faint content on something that is not paper is a picture or a pattern. Text is left unread here
  // on purpose, and the caller reports the area, so nothing is silently treated as clean.
  if (paperShare < MINIMUM_PAPER_SHARE) {
    return { kind: 'textured', paperShare };
  }

  // Stretch so the strongest faint difference becomes black. Other faint values keep their order.
  const scale = WHITE_VALUE / strongestFaint;
  for (let row = tile.top; row < tile.bottom; row++) {
    for (let column = tile.left; column < tile.right; column++) {
      const areaIndex = (row - neighbourhood.top) * areaWidth + (column - neighbourhood.left);
      const difference = differences[areaIndex] ?? 0;
      if (isErased[areaIndex] === 1 || difference < FAINT_NOISE_FLOOR) {
        continue; // stays white
      }
      const stretchedValue = WHITE_VALUE - Math.min(WHITE_VALUE, Math.round(difference * scale));
      const offset = pixelOffset(enhanced, column, row);
      enhanced.pixels[offset] = stretchedValue;
      enhanced.pixels[offset + 1] = stretchedValue;
      enhanced.pixels[offset + 2] = stretchedValue;
    }
  }
  return { kind: 'faint', paperShare };
}

// Makes faint text readable for OCR: visible content is erased, the faint rest is stretched to full
// black and white. Tile by tile, so a gradient or a photo does not hide text placed on it.
export function enhanceFaintContent(
  image: RgbImage,
  backgrounds: TileBackgrounds,
): EnhancedScreenshot {
  const enhanced: RgbImage = {
    width: image.width,
    height: image.height,
    pixels: Buffer.alloc(image.width * image.height * BYTES_PER_PIXEL, WHITE_VALUE),
  };
  const tileCount = backgrounds.tilesAcross * backgrounds.tilesDown;
  const isWeak = new Uint8Array(tileCount);
  const isTextured = new Uint8Array(tileCount);
  const erasedPixels = new Uint8Array(image.width * image.height);
  for (let row = 0; row < backgrounds.tilesDown; row++) {
    for (let column = 0; column < backgrounds.tilesAcross; column++) {
      const tile = tileRectOf(column, row, image);
      const neighbourhood = clipRect(
        growRect(tile, NEIGHBOURHOOD_MARGIN),
        image.width,
        image.height,
      );
      const background = backgrounds.backgroundOf(column, row);
      const { kind } = enhanceTile(image, enhanced, erasedPixels, tile, neighbourhood, background);
      const tileIndex = row * backgrounds.tilesAcross + column;
      isWeak[tileIndex] = kind === 'faint' ? 1 : 0;
      isTextured[tileIndex] = kind === 'textured' ? 1 : 0;
    }
  }
  const grid = { tilesAcross: backgrounds.tilesAcross, tilesDown: backgrounds.tilesDown };
  return {
    image: enhanced,
    weakTiles: { ...grid, isWeak },
    texturedTiles: { ...grid, isWeak: isTextured },
    erasedPixels,
  };
}
