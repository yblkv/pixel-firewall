import type { HiddenWord } from './hidden-words.js';
import type { Rect } from './rgb-image.js';
import { rectHeight, unionRects } from './rgb-image.js';

// Two words are on one line when their vertical extents overlap by at least this share of the
// smaller word height. Words of one line may be this many line heights apart horizontally.
const SAME_LINE_MINIMUM_OVERLAP_RATIO = 0.5;
const MAXIMUM_WORD_GAP_IN_LINE_HEIGHTS = 2;

// Lines of one block may be this many line heights apart vertically and must overlap horizontally.
const MAXIMUM_LINE_GAP_IN_HEIGHTS = 1;

// Hidden text that belongs together: one block of lines becomes one finding.
export interface TextGroup {
  readonly text: string;
  readonly rect: Rect;
  // The highest contrast among the words. It is the honest upper bound: every word is at most this.
  readonly contrastRatio: number;
  // The words of the block, so the caller can judge the block as a whole.
  readonly words: readonly HiddenWord[];
}

interface Line {
  // Words sorted from left to right.
  readonly words: readonly HiddenWord[];
  readonly rect: Rect;
}

interface Block {
  readonly lines: Line[];
  rect: Rect;
}

function verticalOverlap(first: Rect, second: Rect): number {
  return Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
}

// Zero when the rectangles touch or overlap horizontally.
function horizontalGap(first: Rect, second: Rect): number {
  return Math.max(second.left - first.right, first.left - second.right, 0);
}

// The order of the arguments does not matter. This is what lets the grouping ignore the input order.
function isSameLinePair(first: Rect, second: Rect): boolean {
  const smallerHeight = Math.min(rectHeight(first), rectHeight(second));
  const largerHeight = Math.max(rectHeight(first), rectHeight(second));
  return (
    verticalOverlap(first, second) >= SAME_LINE_MINIMUM_OVERLAP_RATIO * smallerHeight &&
    horizontalGap(first, second) <= MAXIMUM_WORD_GAP_IN_LINE_HEIGHTS * largerHeight
  );
}

function isSameBlock(block: Rect, line: Rect): boolean {
  const verticalGap = Math.max(line.top - block.bottom, block.top - line.bottom, 0);
  const horizontallyOverlap = Math.min(block.right, line.right) > Math.max(block.left, line.left);
  return horizontallyOverlap && verticalGap <= MAXIMUM_LINE_GAP_IN_HEIGHTS * rectHeight(line);
}

// Top first, then left: the order lines and blocks are processed in, so the result is stable.
function compareRectsInReadingOrder(first: Rect, second: Rect): number {
  return first.top - second.top || first.left - second.left;
}

// Left first, then top. Two words with the same position are ordered by their text, so the output
// does not depend on the order the OCR returned them in.
function compareWordsLeftToRight(first: HiddenWord, second: HiddenWord): number {
  const positionOrder = first.rect.left - second.rect.left || first.rect.top - second.rect.top;
  if (positionOrder !== 0 || first.text === second.text) {
    return positionOrder;
  }
  return first.text < second.text ? -1 : 1;
}

function createLine(words: readonly HiddenWord[]): Line {
  const sortedWords = [...words].sort(compareWordsLeftToRight);
  return {
    words: sortedWords,
    rect: words.map((word) => word.rect).reduce((union, rect) => unionRects(union, rect)),
  };
}

// A word joins every group it touches. Words that touch each other end up in one group, even when
// a word touches two groups whose words have different tops. Every touching pair is checked when
// its later word arrives, so the groups are the same whatever the input order.
function groupWordsIntoLines(words: readonly HiddenWord[]): Line[] {
  let wordGroups: HiddenWord[][] = [];
  for (const word of words) {
    const touchedGroups = wordGroups.filter((group) =>
      group.some((member) => isSameLinePair(member.rect, word.rect)),
    );
    const untouchedGroups = wordGroups.filter((group) => !touchedGroups.includes(group));
    wordGroups = [...untouchedGroups, [word, ...touchedGroups.flat()]];
  }
  return wordGroups.map(createLine);
}

function groupLinesIntoBlocks(lines: readonly Line[]): Block[] {
  const sortedLines = [...lines].sort((first, second) =>
    compareRectsInReadingOrder(first.rect, second.rect),
  );
  const blocks: Block[] = [];
  for (const line of sortedLines) {
    const [firstMatch, ...otherMatches] = blocks.filter((block) =>
      isSameBlock(block.rect, line.rect),
    );
    if (firstMatch === undefined) {
      blocks.push({ lines: [line], rect: line.rect });
      continue;
    }
    // A line that touches two blocks joins them into one.
    firstMatch.lines.push(line);
    firstMatch.rect = unionRects(firstMatch.rect, line.rect);
    for (const otherMatch of otherMatches) {
      firstMatch.lines.push(...otherMatch.lines);
      firstMatch.rect = unionRects(firstMatch.rect, otherMatch.rect);
      blocks.splice(blocks.indexOf(otherMatch), 1);
    }
  }
  return blocks;
}

// Reading order: lines from top to bottom, words in each line from left to right.
function blockToTextGroup(block: Block): TextGroup {
  const sortedLines = [...block.lines].sort((first, second) =>
    compareRectsInReadingOrder(first.rect, second.rect),
  );
  const lineTexts = sortedLines.map((line) => line.words.map((word) => word.text).join(' '));
  const contrastRatios = block.lines.flatMap((line) =>
    line.words.map((word) => word.contrastRatio),
  );
  return {
    text: lineTexts.join(' '),
    rect: block.rect,
    contrastRatio: Math.max(...contrastRatios),
    words: block.lines.flatMap((line) => line.words),
  };
}

// Joins hidden words into text groups: words to lines, lines to blocks.
export function groupWordsIntoBlocks(words: readonly HiddenWord[]): TextGroup[] {
  return groupLinesIntoBlocks(groupWordsIntoLines(words)).map(blockToTextGroup);
}
