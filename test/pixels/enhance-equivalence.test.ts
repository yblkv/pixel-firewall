import { describe, expect, it } from 'vitest';
import type { RgbColor } from '../../src/color/rgb.js';
import { isIndistinguishable } from '../../src/color/visibility.js';
import {
  enhanceFaintContent,
  FAINT_NOISE_FLOOR,
  MINIMUM_PAPER_SHARE,
  VISIBLE_ERASE_RADIUS,
} from '../../src/pixels/enhance.js';
import { findMostFrequentColor } from '../../src/pixels/region-colors.js';
import type { Rect, RgbImage } from '../../src/pixels/rgb-image.js';
import {
  BYTES_PER_PIXEL,
  clipRect,
  growRect,
  pixelOffset,
  readPixel,
  rectHeight,
  rectWidth,
} from '../../src/pixels/rgb-image.js';
import {
  createTileBackgrounds,
  NEIGHBOURHOOD_MARGIN,
  TILE_SIZE,
  tileRectOf,
} from '../../src/pixels/tile-backgrounds.js';

// This file checks the fast enhancement against a slow reference. The reference is the plain,
// object-based version of the same rules: every neighbourhood is read in full, the background is
// counted with a Map, the erase area is a square, and every visibility verdict is computed directly.
// The fast code must give exactly the same bytes.

const WHITE_VALUE = 255;

// Deterministic random numbers, so a failing case can be reproduced by its seed.
function createRandom(seed: number): (limit: number) => number {
  let state = seed >>> 0 || 1;
  return (limit) => {
    // xorshift32: a small, well-known generator. Good enough to vary the test pictures.
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state % limit;
  };
}

function createBlankImage(width: number, height: number, value: number): RgbImage {
  return { width, height, pixels: Buffer.alloc(width * height * BYTES_PER_PIXEL, value) };
}

function paintRect(image: RgbImage, rect: Rect, color: RgbColor): void {
  for (let row = rect.top; row < rect.bottom; row++) {
    for (let column = rect.left; column < rect.right; column++) {
      const offset = pixelOffset(image, column, row);
      image.pixels[offset] = color.red;
      image.pixels[offset + 1] = color.green;
      image.pixels[offset + 2] = color.blue;
    }
  }
}

function clampChannel(value: number): number {
  return Math.min(255, Math.max(0, value));
}

// Photo-like picture: a base colour per region, with pixel noise of different strength.
function createNoisyImage(
  width: number,
  height: number,
  random: (limit: number) => number,
): RgbImage {
  const image = createBlankImage(width, height, 0);
  const spreads = [0, 2, 6, 40];
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const spread = spreads[random(spreads.length)] ?? 0;
      const base = (row >> 4) * 37 + (column >> 4) * 11;
      const offset = pixelOffset(image, column, row);
      for (let channel = 0; channel < BYTES_PER_PIXEL; channel++) {
        const noise = spread === 0 ? 0 : random(2 * spread + 1) - spread;
        image.pixels[offset + channel] = clampChannel(base + channel * 60 + noise);
      }
    }
  }
  return image;
}

// Page-like picture: paper with small faint and visible marks, lines and a few grey blocks.
function createPageImage(
  width: number,
  height: number,
  random: (limit: number) => number,
): RgbImage {
  const paperValue = random(3) === 0 ? 240 : WHITE_VALUE;
  const image = createBlankImage(width, height, paperValue);
  const markCount = 1 + random(Math.max(1, (width * height) / 40));
  for (let mark = 0; mark < markCount; mark++) {
    const left = random(width);
    const top = random(height);
    const rect: Rect = {
      left,
      top,
      right: Math.min(width, left + 1 + random(9)),
      bottom: Math.min(height, top + 1 + random(5)),
    };
    const kind = random(4);
    if (kind === 0) {
      // Faint mark a few levels off the paper.
      const level = paperValue - 1 - random(7);
      paintRect(image, rect, { red: level, green: level, blue: level });
    } else if (kind === 1) {
      paintRect(image, rect, { red: 0, green: 0, blue: 0 });
    } else if (kind === 2) {
      paintRect(image, rect, {
        red: random(256),
        green: random(256),
        blue: random(256),
      });
    } else {
      const level = random(256);
      paintRect(image, rect, { red: level, green: level, blue: level });
    }
  }
  return image;
}

// Counts the colour that covers most pixels of the rectangle. A tie goes to the smaller colour.
function referenceMostFrequentColor(image: RgbImage, rect: Rect): RgbColor {
  const counts = new Map<number, number>();
  for (let row = rect.top; row < rect.bottom; row++) {
    for (let column = rect.left; column < rect.right; column++) {
      const color = readPixel(image, column, row);
      const key = (color.red << 16) | (color.green << 8) | color.blue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  let bestKey = -1;
  let bestCount = 0;
  for (const [key, count] of counts) {
    if (count > bestCount || (count === bestCount && key < bestKey)) {
      bestKey = key;
      bestCount = count;
    }
  }
  return { red: (bestKey >> 16) & 0xff, green: (bestKey >> 8) & 0xff, blue: bestKey & 0xff };
}

// Square neighbourhood growth, written the plain way: every marked pixel marks its whole square.
function referenceGrowMask(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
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

type ReferenceKind = 'clean' | 'faint' | 'textured';

function referenceEnhanceTile(
  image: RgbImage,
  enhanced: RgbImage,
  erasedPixels: Uint8Array,
  tile: Rect,
  neighbourhood: Rect,
  background: RgbColor,
): ReferenceKind {
  const areaWidth = rectWidth(neighbourhood);
  const areaHeight = rectHeight(neighbourhood);
  const areaSize = areaWidth * areaHeight;
  const differences = new Uint8Array(areaSize);
  const isVisible = new Uint8Array(areaSize);
  for (let row = 0; row < areaHeight; row++) {
    for (let column = 0; column < areaWidth; column++) {
      const color = readPixel(image, neighbourhood.left + column, neighbourhood.top + row);
      const difference = Math.max(
        Math.abs(color.red - background.red),
        Math.abs(color.green - background.green),
        Math.abs(color.blue - background.blue),
      );
      const areaIndex = row * areaWidth + column;
      differences[areaIndex] = difference;
      if (difference >= FAINT_NOISE_FLOOR && !isIndistinguishable(color, background)) {
        isVisible[areaIndex] = 1;
      }
    }
  }
  const isErased = referenceGrowMask(isVisible, areaWidth, areaHeight, VISIBLE_ERASE_RADIUS);
  for (let row = tile.top; row < tile.bottom; row++) {
    for (let column = tile.left; column < tile.right; column++) {
      const areaIndex = (row - neighbourhood.top) * areaWidth + (column - neighbourhood.left);
      erasedPixels[row * image.width + column] = isErased[areaIndex] ?? 0;
    }
  }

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
  if (paperShare < MINIMUM_PAPER_SHARE) {
    return 'textured';
  }

  const scale = WHITE_VALUE / strongestFaint;
  for (let row = tile.top; row < tile.bottom; row++) {
    for (let column = tile.left; column < tile.right; column++) {
      const areaIndex = (row - neighbourhood.top) * areaWidth + (column - neighbourhood.left);
      const difference = differences[areaIndex] ?? 0;
      if (isErased[areaIndex] === 1 || difference < FAINT_NOISE_FLOOR) {
        continue;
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

interface ReferenceResult {
  readonly image: Buffer;
  readonly isWeak: Uint8Array;
  readonly isTextured: Uint8Array;
  readonly erasedPixels: Uint8Array;
}

function referenceEnhance(image: RgbImage): ReferenceResult {
  const tilesAcross = Math.ceil(image.width / TILE_SIZE);
  const tilesDown = Math.ceil(image.height / TILE_SIZE);
  const enhanced = createBlankImage(image.width, image.height, WHITE_VALUE);
  const isWeak = new Uint8Array(tilesAcross * tilesDown);
  const isTextured = new Uint8Array(tilesAcross * tilesDown);
  const erasedPixels = new Uint8Array(image.width * image.height);
  for (let row = 0; row < tilesDown; row++) {
    for (let column = 0; column < tilesAcross; column++) {
      const tile = tileRectOf(column, row, image);
      const neighbourhood = clipRect(
        growRect(tile, NEIGHBOURHOOD_MARGIN),
        image.width,
        image.height,
      );
      const background = referenceMostFrequentColor(image, neighbourhood);
      const kind = referenceEnhanceTile(
        image,
        enhanced,
        erasedPixels,
        tile,
        neighbourhood,
        background,
      );
      const tileIndex = row * tilesAcross + column;
      isWeak[tileIndex] = kind === 'faint' ? 1 : 0;
      isTextured[tileIndex] = kind === 'textured' ? 1 : 0;
    }
  }
  return { image: enhanced.pixels, isWeak, isTextured, erasedPixels };
}

// Counts of what the reference found, so the comparison cannot pass on pictures that show nothing.
interface CoverageTotals {
  weakTiles: number;
  texturedTiles: number;
  erasedPixels: number;
}

const coverage: CoverageTotals = { weakTiles: 0, texturedTiles: 0, erasedPixels: 0 };

function countFlags(flags: Uint8Array): number {
  return flags.reduce((sum, flag) => sum + flag, 0);
}

const SIZES: readonly (readonly [number, number])[] = [
  [1, 1],
  [2, 3],
  [5, 17],
  [15, 15],
  [16, 16],
  [17, 17],
  [33, 7],
  [47, 49],
  [64, 64],
  [100, 33],
  [129, 65],
];

describe('enhanceFaintContent matches the reference byte for byte', () => {
  for (const [width, height] of SIZES) {
    for (const seed of [1, 2]) {
      it(`gives the same result on a noisy ${width}x${height} picture (seed ${seed})`, async () => {
        const image = createNoisyImage(width, height, createRandom(seed));
        const expected = referenceEnhance(image);

        const actual = await enhanceFaintContent(image, createTileBackgrounds(image));

        expect(actual.image.pixels.equals(expected.image)).toBe(true);
        expect(Buffer.from(actual.weakTiles.isWeak).equals(Buffer.from(expected.isWeak))).toBe(
          true,
        );
        expect(
          Buffer.from(actual.texturedTiles.isWeak).equals(Buffer.from(expected.isTextured)),
        ).toBe(true);
        expect(Buffer.from(actual.erasedPixels).equals(Buffer.from(expected.erasedPixels))).toBe(
          true,
        );
        coverage.weakTiles += countFlags(expected.isWeak);
        coverage.texturedTiles += countFlags(expected.isTextured);
        coverage.erasedPixels += countFlags(expected.erasedPixels);
      });

      it(`gives the same result on a page-like ${width}x${height} picture (seed ${seed})`, async () => {
        const image = createPageImage(width, height, createRandom(seed + 100));
        const expected = referenceEnhance(image);

        const actual = await enhanceFaintContent(image, createTileBackgrounds(image));

        expect(actual.image.pixels.equals(expected.image)).toBe(true);
        expect(Buffer.from(actual.weakTiles.isWeak).equals(Buffer.from(expected.isWeak))).toBe(
          true,
        );
        expect(
          Buffer.from(actual.texturedTiles.isWeak).equals(Buffer.from(expected.isTextured)),
        ).toBe(true);
        expect(Buffer.from(actual.erasedPixels).equals(Buffer.from(expected.erasedPixels))).toBe(
          true,
        );
        coverage.weakTiles += countFlags(expected.isWeak);
        coverage.texturedTiles += countFlags(expected.isTextured);
        coverage.erasedPixels += countFlags(expected.erasedPixels);
      });
    }
  }

  it('exercises faint, textured and erased content, not only clean pictures', () => {
    // Runs after the cases above (vitest keeps the order inside one file), so the totals are complete.
    expect(coverage.weakTiles).toBeGreaterThan(0);
    expect(coverage.texturedTiles).toBeGreaterThan(0);
    expect(coverage.erasedPixels).toBeGreaterThan(0);
  });
});

describe('findMostFrequentColor matches the reference', () => {
  it('picks the same colour on random rectangles, including ties', () => {
    const random = createRandom(7);
    // Few distinct colours, so counts often tie and the tie rule is exercised.
    const image = createBlankImage(40, 40, 0);
    for (let row = 0; row < 40; row++) {
      for (let column = 0; column < 40; column++) {
        const level = random(4) * 80;
        paintRect(
          image,
          { left: column, top: row, right: column + 1, bottom: row + 1 },
          {
            red: level,
            green: 255 - level,
            blue: random(2) * 128,
          },
        );
      }
    }
    for (let attempt = 0; attempt < 200; attempt++) {
      const left = random(40);
      const top = random(40);
      const rect: Rect = {
        left,
        top,
        right: left + 1 + random(40 - left),
        bottom: top + 1 + random(40 - top),
      };

      expect(findMostFrequentColor(image, rect)).toEqual(referenceMostFrequentColor(image, rect));
    }
  });
});

describe('enhanceFaintContent yields to timers', () => {
  it('lets a timer fire while a tall picture is being enhanced', async () => {
    // A noisy picture keeps every tile busy, so the enhancement takes many milliseconds. The timer is
    // scheduled first; it must fire before the enhancement is finished.
    const image = createNoisyImage(640, 480, createRandom(3));
    let isEnhancementDone = false;
    let timerFiredBeforeDone = false;
    const timer = setTimeout(() => {
      timerFiredBeforeDone = !isEnhancementDone;
    }, 0);

    await enhanceFaintContent(image, createTileBackgrounds(image));
    isEnhancementDone = true;
    clearTimeout(timer);

    expect(timerFiredBeforeDone).toBe(true);
  });
});
