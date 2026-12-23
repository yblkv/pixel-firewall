import { describe, expect, it } from 'vitest';
import type { RgbColor } from '../../../src/color/rgb.js';
import {
  decideToggledPaint,
  judgeToggledWords,
  MINIMUM_SHOWN_COLUMN_SHARE,
  MINIMUM_SHOWN_ROW_SHARE,
  type PaintSnapshots,
  type WordPicture,
} from '../../../src/dom/paint/decide-toggled-paint.js';
import { BYTES_PER_PIXEL, type RgbImage } from '../../../src/pixels/rgb-image.js';

const WHITE: RgbColor = { red: 255, green: 255, blue: 255 };
const BLACK: RgbColor = { red: 0, green: 0, blue: 0 };
const PALE: RgbColor = { red: 250, green: 250, blue: 250 };
const WORD_WIDTH = 10;
const BOX_HEIGHT = 10;

// Builds an image of the given width where colorAt says the color of each pixel. Test helper.
function imageOf(width: number, colorAt: (column: number, row: number) => RgbColor): RgbImage {
  const pixels = Buffer.alloc(width * BOX_HEIGHT * BYTES_PER_PIXEL);
  for (let row = 0; row < BOX_HEIGHT; row++) {
    for (let column = 0; column < width; column++) {
      const color = colorAt(column, row);
      const offset = (row * width + column) * BYTES_PER_PIXEL;
      pixels[offset] = color.red;
      pixels[offset + 1] = color.green;
      pixels[offset + 2] = color.blue;
    }
  }
  return { width, height: BOX_HEIGHT, pixels };
}

// The snapshots of a text box of wordCount words, each word WORD_WIDTH pixels wide, with the text "word" (a word with
// letters). The words listed in visibleWords are drawn with stripes of the ink color, in the first and the last
// picture. Hiding the text removes the ink. Returns the snapshots of the whole box and of each word.
function snapshotsOf(
  wordCount: number,
  visibleWords: readonly number[],
  ink: RgbColor = BLACK,
): { box: PaintSnapshots; words: WordPicture[] } {
  // The color of one column: ink stripes on the drawn words, white elsewhere. Every third column is ink, so the stripes
  // cover 40% of a word's columns and all of its rows.
  const shown = (x: number): RgbColor => {
    const isWordVisible = visibleWords.includes(Math.floor(x / WORD_WIDTH));
    return isWordVisible && x % 3 === 0 ? ink : WHITE;
  };
  const width = wordCount * WORD_WIDTH;
  const shownBox = imageOf(width, shown);
  const hiddenBox = imageOf(width, () => WHITE);
  const words = Array.from({ length: wordCount }, (_, index) => {
    // A word is the same picture with its own part of the columns.
    const wordColorAt =
      (colorAt: (x: number, row: number) => RgbColor) => (column: number, row: number) =>
        colorAt(index * WORD_WIDTH + column, row);
    return {
      text: 'word',
      snapshots: {
        before: imageOf(WORD_WIDTH, wordColorAt(shown)),
        hidden: imageOf(
          WORD_WIDTH,
          wordColorAt(() => WHITE),
        ),
        after: imageOf(WORD_WIDTH, wordColorAt(shown)),
      },
    };
  });
  return { box: { before: shownBox, hidden: hiddenBox, after: shownBox }, words };
}

// A single word of WORD_WIDTH columns in which only the given columns and rows are ink. The first and the last picture
// have the ink, the hidden picture is white. Test helper.
function wordWithInk(
  text: string,
  inkColumns: readonly number[],
  inkRows: readonly number[] = Array.from({ length: BOX_HEIGHT }, (_, row) => row),
): WordPicture {
  const isInk = (column: number, row: number): boolean =>
    inkColumns.includes(column) && inkRows.includes(row);
  const shown = imageOf(WORD_WIDTH, (column, row) => (isInk(column, row) ? BLACK : WHITE));
  return {
    text,
    snapshots: { before: shown, hidden: imageOf(WORD_WIDTH, () => WHITE), after: shown },
  };
}

// Judges one word alone, on its own picture as the whole box.
function doesWordShow(word: WordPicture): boolean {
  const judgement = judgeToggledWords(word.snapshots, [word]);
  if (judgement.kind !== 'judged') {
    throw new Error('The test word should be judged, not unstable');
  }
  return judgement.showsWord[0] === true;
}

describe('decideToggledPaint', () => {
  it('finds black text visible when most of its words show', () => {
    const { box, words } = snapshotsOf(4, [0, 1, 2]);
    expect(decideToggledPaint(box, words, BLACK, false)).toEqual({ kind: 'visible' });
  });

  it('finds pale text hidden, with the contrast as evidence', () => {
    const { box, words } = snapshotsOf(4, [], PALE);
    expect(decideToggledPaint(box, words, PALE, false)).toEqual({
      kind: 'hidden',
      rule: 'low-contrast',
      evidence: 'contrast 1.04:1',
    });
  });

  it('finds black text hidden by something else, when no word shows', () => {
    const { box, words } = snapshotsOf(4, []);
    expect(decideToggledPaint(box, words, BLACK, false)).toEqual({
      kind: 'hidden',
      rule: 'not-visible',
      evidence: 'adds no visible pixels to the page',
    });
  });

  it('does not let one showing word of four excuse the whole sentence', () => {
    const { box, words } = snapshotsOf(4, [0]);
    expect(decideToggledPaint(box, words, BLACK, false).kind).toBe('hidden');
  });

  it('counts a text as visible when half of its words show', () => {
    const { box, words } = snapshotsOf(4, [1, 3]);
    expect(decideToggledPaint(box, words, BLACK, false)).toEqual({ kind: 'visible' });
  });

  it('refuses to judge a page that moves inside the text box', () => {
    const { box, words } = snapshotsOf(4, [0, 1, 2, 3]);
    // Every third pixel of the last picture is changed: far above the share of a still page.
    const moving: RgbImage = {
      ...box.after,
      pixels: Buffer.from(box.after.pixels.map((value, index) => (index % 9 === 0 ? 128 : value))),
    };
    expect(decideToggledPaint({ ...box, after: moving }, words, BLACK, false)).toEqual({
      kind: 'unstable',
    });
  });

  it('throws when there is no word to judge', () => {
    const { box } = snapshotsOf(4, [0]);
    expect(() => decideToggledPaint(box, [], BLACK, false)).toThrow();
  });

  it('counts a word with no area as a word that does not show, so a command keeps its words count', () => {
    const { box, words } = snapshotsOf(3, [0, 1, 2]);
    expect(judgeToggledWords(box, [words[0] ?? null, null, words[2] ?? null])).toEqual({
      kind: 'judged',
      showsWord: [true, false, true],
    });
  });
});

describe('a word shows only with enough of its shape', () => {
  // The thresholds are the shares of the box, so a word of WORD_WIDTH columns and BOX_HEIGHT rows needs this many.
  const minimumRows = Math.ceil(MINIMUM_SHOWN_ROW_SHARE * BOX_HEIGHT);
  const minimumColumns = Math.ceil(MINIMUM_SHOWN_COLUMN_SHARE * WORD_WIDTH);
  const allRows = Array.from({ length: BOX_HEIGHT }, (_, row) => row);

  it('does not show a word with letters for one changed column, a sliver of a letter', () => {
    expect(doesWordShow(wordWithInk('l', [4], allRows))).toBe(false);
  });

  it('does not show a word with letters for one changed row, a thin line across it', () => {
    const allColumns = Array.from({ length: WORD_WIDTH }, (_, index) => index);
    expect(doesWordShow(wordWithInk('word', allColumns, [3]))).toBe(false);
  });

  it('shows a word with letters when its changed pixels reach the minimum rows and columns', () => {
    const columns = Array.from({ length: minimumColumns }, (_, index) => index);
    const rows = allRows.slice(0, minimumRows);
    expect(doesWordShow(wordWithInk('word', columns, rows))).toBe(true);
  });

  it('does not show a word with letters that has one column fewer than the minimum', () => {
    const columns = Array.from({ length: minimumColumns - 1 }, (_, index) => index);
    expect(doesWordShow(wordWithInk('word', columns, allRows))).toBe(false);
  });

  it('shows a mark without letters for one changed pixel', () => {
    expect(doesWordShow(wordWithInk('—', [4], [5]))).toBe(true);
  });
});
