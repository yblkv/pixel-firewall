import { describe, expect, it } from 'vitest';
import type { RgbColor } from '../../../src/color/rgb.js';
import { decideTextPaint } from '../../../src/dom/paint/decide-text-paint.js';
import { BYTES_PER_PIXEL, type RgbImage } from '../../../src/pixels/rgb-image.js';

const WHITE: RgbColor = { red: 255, green: 255, blue: 255 };
const BLACK: RgbColor = { red: 0, green: 0, blue: 0 };
const PALE: RgbColor = { red: 250, green: 250, blue: 250 };
const DARK_PANEL: RgbColor = { red: 18, green: 35, blue: 51 };
const BOX_WIDTH = 60;
const BOX_HEIGHT = 20;

// Builds an image where colorAt says the color of each pixel. Test helper.
function imageOf(colorAt: (column: number, row: number) => RgbColor): RgbImage {
  const pixels = Buffer.alloc(BOX_WIDTH * BOX_HEIGHT * BYTES_PER_PIXEL);
  for (let row = 0; row < BOX_HEIGHT; row++) {
    for (let column = 0; column < BOX_WIDTH; column++) {
      const color = colorAt(column, row);
      const offset = (row * BOX_WIDTH + column) * BYTES_PER_PIXEL;
      pixels[offset] = color.red;
      pixels[offset + 1] = color.green;
      pixels[offset + 2] = color.blue;
    }
  }
  return { width: BOX_WIDTH, height: BOX_HEIGHT, pixels };
}

// A line of black pixels across the middle row. A line is not text, whatever its color.
const BLACK_LINE_ROW = 10;
const isBlackLine = (column: number, row: number): boolean => row === BLACK_LINE_ROW && column >= 0;

describe('decideTextPaint', () => {
  it('finds pale text on a white box as low contrast, with the contrast as evidence', () => {
    const verdict = decideTextPaint(
      imageOf(() => WHITE),
      PALE,
      false,
    );
    expect(verdict).toEqual({ kind: 'hidden', rule: 'low-contrast', evidence: 'contrast 1.04:1' });
  });

  it('finds black text under an opaque white block as not visible', () => {
    const verdict = decideTextPaint(
      imageOf(() => WHITE),
      BLACK,
      false,
    );
    expect(verdict).toEqual({
      kind: 'hidden',
      rule: 'not-visible',
      evidence: 'adds no visible pixels to the page',
    });
  });

  it('keeps visible black text visible', () => {
    // Text strokes: every fifth column is black, the rest is white.
    const verdict = decideTextPaint(
      imageOf((column) => (column % 5 === 0 ? BLACK : WHITE)),
      BLACK,
      false,
    );
    expect(verdict).toEqual({ kind: 'visible' });
  });

  it('does not count a black line as the text when the text is pale', () => {
    // A strike-through line over pale text: the line is distinct from the background, but it is not the
    // expected text color, so the pale text is still hidden.
    const verdict = decideTextPaint(
      imageOf((column, row) => (isBlackLine(column, row) ? BLACK : WHITE)),
      PALE,
      false,
    );
    expect(verdict).toEqual({ kind: 'hidden', rule: 'low-contrast', evidence: 'contrast 1.04:1' });
  });

  it('does not count a black dot as the text when the text is pale', () => {
    const verdict = decideTextPaint(
      imageOf((column, row) => (column === 3 && row === 3 ? BLACK : WHITE)),
      PALE,
      false,
    );
    expect(verdict.kind).toBe('hidden');
  });

  it('keeps white text on a dark panel visible', () => {
    const verdict = decideTextPaint(
      imageOf((column) => (column % 4 === 0 ? WHITE : DARK_PANEL)),
      WHITE,
      false,
    );
    expect(verdict).toEqual({ kind: 'visible' });
  });

  it('keeps text visible on a busy background, because its pixels cannot be told apart', () => {
    // Every pixel has another color, like a photo: the plain background is too small a share.
    const verdict = decideTextPaint(
      imageOf((column, row) => ({ red: column * 4, green: row * 12, blue: (column + row) % 256 })),
      BLACK,
      false,
    );
    expect(verdict).toEqual({ kind: 'visible' });
  });

  it('treats an unknown text color as hidden when no stroke is on the background', () => {
    const verdict = decideTextPaint(
      imageOf(() => WHITE),
      null,
      false,
    );
    expect(verdict).toEqual({
      kind: 'hidden',
      rule: 'low-contrast',
      evidence: 'no text stroke on the background',
    });
  });

  it('treats an unknown text color as visible when any stroke is on the background', () => {
    const verdict = decideTextPaint(
      imageOf((column) => (column % 5 === 0 ? BLACK : WHITE)),
      null,
      false,
    );
    expect(verdict).toEqual({ kind: 'visible' });
  });
});
