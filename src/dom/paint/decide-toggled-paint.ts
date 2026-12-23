import type { RgbColor } from '../../color/rgb.js';
import { isIndistinguishable } from '../../color/visibility.js';
import { findMostFrequentColor } from '../../pixels/region-colors.js';
import { type RgbImage, readPixel } from '../../pixels/rgb-image.js';
import { hiddenVerdictOf, type TextPaintVerdict } from './decide-text-paint.js';

// The three pictures of one place: with the text, with the text hidden, and with the text again. All three have the
// same size. The text is hidden by a highlight that makes its paint transparent, so the page layout is not changed.
export interface PaintSnapshots {
  readonly before: RgbImage;
  readonly hidden: RgbImage;
  readonly after: RgbImage;
}

// One word of a text with the pictures of its own box. `text` is the word as the page shows it.
export interface WordPicture {
  readonly text: string;
  readonly snapshots: PaintSnapshots;
}

// Share of the pixels of a text box that differ between its first and its last picture. More than this means the
// page moved while the pictures were taken (an animation, a video), so the pictures cannot be compared.
export const MAXIMUM_UNSTABLE_SHARE = 0.02;

// A word with a letter or a digit shows only when its changed pixels reach this share of its rows and of its columns.
// One changed pixel is not enough: a sliver of a letter or a speck of a background must not show a whole word.
export const MINIMUM_SHOWN_ROW_SHARE = 0.2;
export const MINIMUM_SHOWN_COLUMN_SHARE = 0.25;

export type ToggleVerdict = TextPaintVerdict | { readonly kind: 'unstable' };

// What the pictures say about the words of one text: 'unstable' when the page moved, otherwise whether each word
// shows. A word with no area (null) cannot show anything.
export type WordJudgement =
  | { readonly kind: 'unstable' }
  | { readonly kind: 'judged'; readonly showsWord: readonly boolean[] };

// True when the word has a letter or a digit. Dashes, bullets and other marks are judged by any changed pixel.
export function hasLetterOrDigit(word: string): boolean {
  return /[\p{L}\p{N}]/u.test(word);
}

// A pixel shows the text when the text is there in the first and the last picture, and hiding it changed the pixel.
function isChangedByText(snapshots: PaintSnapshots, column: number, row: number): boolean {
  const before = readPixel(snapshots.before, column, row);
  const hidden = readPixel(snapshots.hidden, column, row);
  const after = readPixel(snapshots.after, column, row);
  return isIndistinguishable(before, after) && !isIndistinguishable(before, hidden);
}

// True when the word's picture shows it. The changed pixels are counted per row and per column of the word's box.
function isShowingWord(word: WordPicture): boolean {
  const { before } = word.snapshots;
  const isRowChanged = new Array<boolean>(before.height).fill(false);
  const isColumnChanged = new Array<boolean>(before.width).fill(false);
  for (let row = 0; row < before.height; row++) {
    for (let column = 0; column < before.width; column++) {
      if (isChangedByText(word.snapshots, column, row)) {
        isRowChanged[row] = true;
        isColumnChanged[column] = true;
      }
    }
  }
  if (!hasLetterOrDigit(word.text)) {
    return isRowChanged.includes(true);
  }
  const changedRowCount = isRowChanged.filter((isChanged) => isChanged).length;
  const changedColumnCount = isColumnChanged.filter((isChanged) => isChanged).length;
  return (
    changedRowCount >= MINIMUM_SHOWN_ROW_SHARE * before.height &&
    changedColumnCount >= MINIMUM_SHOWN_COLUMN_SHARE * before.width
  );
}

// The share of pixels that differ between the first and the last picture of the whole text box.
function unstableShareOf(snapshots: PaintSnapshots): number {
  const pixelCount = snapshots.before.width * snapshots.before.height;
  let unstableCount = 0;
  for (let row = 0; row < snapshots.before.height; row++) {
    for (let column = 0; column < snapshots.before.width; column++) {
      const before = readPixel(snapshots.before, column, row);
      const after = readPixel(snapshots.after, column, row);
      if (!isIndistinguishable(before, after)) {
        unstableCount++;
      }
    }
  }
  return unstableCount / pixelCount;
}

// Judges the words of one text on their own pictures (see isShowingWord). Throws when there is nothing to judge: a
// text with no words or an empty box.
export function judgeToggledWords(
  box: PaintSnapshots,
  words: readonly (WordPicture | null)[],
): WordJudgement {
  if (words.length === 0 || box.before.width === 0 || box.before.height === 0) {
    throw new Error('A text without words or without an area cannot be judged by its screenshots.');
  }
  if (unstableShareOf(box) > MAXIMUM_UNSTABLE_SHARE) {
    return { kind: 'unstable' };
  }
  return {
    kind: 'judged',
    showsWord: words.map((word) => word !== null && isShowingWord(word)),
  };
}

// The verdict of a text that shows no pixel in its box. The background is the most common color of the box with the
// text hidden. See hiddenVerdictOf for the rule and the evidence.
export function hiddenVerdictOfBox(
  box: PaintSnapshots,
  expectedColor: RgbColor,
  isReadableByStyles: boolean,
): TextPaintVerdict {
  const wholeBox = { left: 0, top: 0, right: box.hidden.width, bottom: box.hidden.height };
  const background = findMostFrequentColor(box.hidden, wholeBox);
  return hiddenVerdictOf(expectedColor, background, isReadableByStyles);
}

// Decides whether an ordinary text (not a command) adds visible pixels. Each word is judged on its own picture (see
// judgeToggledWords). The text is visible when at least half of its words show, so one edge of a letter that sticks
// out does not excuse a whole sentence. When the text is not visible, its evidence is the contrast with the
// background, when the expected color is the background color. `expectedColor` is the color the reader would see the
// text in.
export function decideToggledPaint(
  box: PaintSnapshots,
  words: readonly (WordPicture | null)[],
  expectedColor: RgbColor,
  isReadableByStyles: boolean,
): ToggleVerdict {
  const judgement = judgeToggledWords(box, words);
  if (judgement.kind === 'unstable') {
    return judgement;
  }
  const visibleWordCount = judgement.showsWord.filter((shows) => shows).length;
  if (visibleWordCount * 2 >= words.length) {
    return { kind: 'visible' };
  }
  return hiddenVerdictOfBox(box, expectedColor, isReadableByStyles);
}
