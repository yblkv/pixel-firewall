import type { RgbColor } from '../color/rgb.js';
import { isIndistinguishable } from '../color/visibility.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { BYTES_PER_PIXEL, clipRect, growRect, pixelOffset } from './rgb-image.js';
import type { TileBackgrounds } from './tile-backgrounds.js';
import { NEIGHBOURHOOD_MARGIN, TILE_SIZE, tileRectOf } from './tile-backgrounds.js';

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

// Decides whether a colour is visible on a background. The verdict is passed to the caller as a function
// so that the caller can keep a cache of verdicts.
type VisibilityCheck = (background: RgbColor, red: number, green: number, blue: number) => boolean;

// Packs a colour into one number so that the same colour can be looked up quickly.
function packColor(red: number, green: number, blue: number): number {
  return (red << 16) | (green << 8) | blue;
}

// Marks every pixel within `radius` of a visible pixel (a square neighbourhood). The visible pixels are
// given as a list of indexes, so the work follows the amount of visible content, not the area size.
function growVisibleMask(
  visibleIndexes: Uint32Array,
  visibleCount: number,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const grown = new Uint8Array(width * height);
  for (let listPosition = 0; listPosition < visibleCount; listPosition++) {
    const index = visibleIndexes[listPosition] ?? 0;
    const row = Math.floor(index / width);
    const column = index - row * width;
    const lastRow = Math.min(height - 1, row + radius);
    const lastColumn = Math.min(width - 1, column + radius);
    for (let targetRow = Math.max(0, row - radius); targetRow <= lastRow; targetRow++) {
      for (
        let targetColumn = Math.max(0, column - radius);
        targetColumn <= lastColumn;
        targetColumn++
      ) {
        grown[targetRow * width + targetColumn] = 1;
      }
    }
  }
  return grown;
}

// Remembers the verdict for each colour. The verdict depends only on the background, and neighbouring
// tiles of plain paper share one background, so the remembered verdicts are kept while it stays the same.
function createVisibilityCheck(): VisibilityCheck {
  let knownBackground = -1;
  let verdicts = new Map<number, boolean>();
  return (background, red, green, blue) => {
    const backgroundKey = packColor(background.red, background.green, background.blue);
    if (backgroundKey !== knownBackground) {
      knownBackground = backgroundKey;
      verdicts = new Map<number, boolean>();
    }
    const colorKey = packColor(red, green, blue);
    let isVisibleColor = verdicts.get(colorKey);
    if (isVisibleColor === undefined) {
      isVisibleColor = !isIndistinguishable({ red, green, blue }, background);
      verdicts.set(colorKey, isVisibleColor);
    }
    return isVisibleColor;
  };
}

// The smallest and the largest value of each channel inside each tile. Stored tile after tile, three
// values per tile (red, green, blue).
interface TileChannelRanges {
  readonly lowest: Uint8Array;
  readonly highest: Uint8Array;
}

// One pass over the picture gives the channel ranges of every tile, so that a neighbourhood can be
// checked without reading its pixels again.
function measureTileChannelRanges(
  image: RgbImage,
  tilesAcross: number,
  tilesDown: number,
): TileChannelRanges {
  const valueCount = tilesAcross * tilesDown * BYTES_PER_PIXEL;
  const lowest = new Uint8Array(valueCount).fill(WHITE_VALUE);
  const highest = new Uint8Array(valueCount);
  for (let row = 0; row < image.height; row++) {
    const tileRow = Math.floor(row / TILE_SIZE);
    for (let column = 0; column < image.width; column++) {
      const tileBase = (tileRow * tilesAcross + Math.floor(column / TILE_SIZE)) * BYTES_PER_PIXEL;
      const offset = pixelOffset(image, column, row);
      for (let channel = 0; channel < BYTES_PER_PIXEL; channel++) {
        const value = image.pixels[offset + channel] ?? 0;
        const slot = tileBase + channel;
        if (value < (lowest[slot] ?? WHITE_VALUE)) {
          lowest[slot] = value;
        }
        if (value > (highest[slot] ?? 0)) {
          highest[slot] = value;
        }
      }
    }
  }
  return { lowest, highest };
}

// True when every channel varies by less than the noise floor over the neighbourhood: the 3x3 tiles
// around the tile, cut at the image edge. The background is one of the neighbourhood colours, so every
// pixel then lies within the noise floor of it. Nothing in such a neighbourhood can be faint or visible,
// which means the tile is clean and its background does not need to be found.
function isNeighbourhoodFlat(
  ranges: TileChannelRanges,
  tilesAcross: number,
  tilesDown: number,
  column: number,
  row: number,
): boolean {
  const firstRow = Math.max(0, row - 1);
  const lastRow = Math.min(tilesDown - 1, row + 1);
  const firstColumn = Math.max(0, column - 1);
  const lastColumn = Math.min(tilesAcross - 1, column + 1);
  for (let channel = 0; channel < BYTES_PER_PIXEL; channel++) {
    let lowest = WHITE_VALUE;
    let highest = 0;
    for (let neighbourRow = firstRow; neighbourRow <= lastRow; neighbourRow++) {
      for (let neighbourColumn = firstColumn; neighbourColumn <= lastColumn; neighbourColumn++) {
        const slot = (neighbourRow * tilesAcross + neighbourColumn) * BYTES_PER_PIXEL + channel;
        lowest = Math.min(lowest, ranges.lowest[slot] ?? WHITE_VALUE);
        highest = Math.max(highest, ranges.highest[slot] ?? 0);
      }
    }
    if (highest - lowest >= FAINT_NOISE_FLOOR) {
      return false;
    }
  }
  return true;
}

// What a tile holds: nothing faint, faint text OCR should read, or faint content in a texture (a
// photo or a busy pattern) that OCR cannot read as text.
type TileKind = 'clean' | 'faint' | 'textured';

// Works on one tile that is not flat. The background and the stretch come from the neighbourhood (tile
// plus margin), but only the tile's own pixels are written. Returns what the tile holds.
function enhanceTile(
  image: RgbImage,
  enhanced: RgbImage,
  erasedPixels: Uint8Array,
  tile: Rect,
  neighbourhood: Rect,
  background: RgbColor,
  isVisibleColor: VisibilityCheck,
): TileKind {
  const areaWidth = neighbourhood.right - neighbourhood.left;
  const areaHeight = neighbourhood.bottom - neighbourhood.top;
  const areaSize = areaWidth * areaHeight;
  // The largest channel difference from the background, for every pixel of the neighbourhood.
  const differences = new Uint8Array(areaSize);
  // Indexes of the visible pixels in the order they are found. Only the first visibleCount are used.
  const visibleIndexes = new Uint32Array(areaSize);
  let visibleCount = 0;
  // Neighbouring pixels are often the same colour, so the last verdict is reused before a lookup.
  let lastPackedColor = -1;
  let lastVerdict = false;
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
      if (largestDifference < FAINT_NOISE_FLOOR) {
        continue;
      }
      const packedColor = packColor(red, green, blue);
      if (packedColor !== lastPackedColor) {
        lastPackedColor = packedColor;
        lastVerdict = isVisibleColor(background, red, green, blue);
      }
      if (lastVerdict) {
        visibleIndexes[visibleCount] = areaIndex;
        visibleCount++;
      }
    }
  }

  const isErased = growVisibleMask(
    visibleIndexes,
    visibleCount,
    areaWidth,
    areaHeight,
    VISIBLE_ERASE_RADIUS,
  );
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
    return 'clean';
  }
  // Faint content on something that is not paper is a picture or a pattern. Text is left unread here
  // on purpose, and the caller reports the area, so nothing is silently treated as clean.
  if (paperShare < MINIMUM_PAPER_SHARE) {
    return 'textured';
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
  return 'faint';
}

// Lets the event loop run. Enhancing a tall screenshot takes seconds, and the OCR time limit is a timer
// that must still fire on time while the picture is processed.
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

// Makes faint text readable for OCR: visible content is erased, the faint rest is stretched to full
// black and white. Tile by tile, so a gradient or a photo does not hide text placed on it.
export async function enhanceFaintContent(
  image: RgbImage,
  backgrounds: TileBackgrounds,
): Promise<EnhancedScreenshot> {
  const { tilesAcross, tilesDown } = backgrounds;
  const enhanced: RgbImage = {
    width: image.width,
    height: image.height,
    pixels: Buffer.alloc(image.width * image.height * BYTES_PER_PIXEL, WHITE_VALUE),
  };
  const tileCount = tilesAcross * tilesDown;
  const isWeak = new Uint8Array(tileCount);
  const isTextured = new Uint8Array(tileCount);
  const erasedPixels = new Uint8Array(image.width * image.height);
  const ranges = measureTileChannelRanges(image, tilesAcross, tilesDown);
  const isVisibleColor = createVisibilityCheck();
  for (let row = 0; row < tilesDown; row++) {
    for (let column = 0; column < tilesAcross; column++) {
      // Flat tiles stay white and clean, so they skip the background search and the pixel work.
      if (isNeighbourhoodFlat(ranges, tilesAcross, tilesDown, column, row)) {
        continue;
      }
      const tile = tileRectOf(column, row, image);
      const neighbourhood = clipRect(
        growRect(tile, NEIGHBOURHOOD_MARGIN),
        image.width,
        image.height,
      );
      const background = backgrounds.backgroundOf(column, row);
      const kind = enhanceTile(
        image,
        enhanced,
        erasedPixels,
        tile,
        neighbourhood,
        background,
        isVisibleColor,
      );
      const tileIndex = row * tilesAcross + column;
      isWeak[tileIndex] = kind === 'faint' ? 1 : 0;
      isTextured[tileIndex] = kind === 'textured' ? 1 : 0;
    }
    await yieldToEventLoop();
  }
  const grid = { tilesAcross, tilesDown };
  return {
    image: enhanced,
    weakTiles: { ...grid, isWeak },
    texturedTiles: { ...grid, isWeak: isTextured },
    erasedPixels,
  };
}
