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
  readonly words: HiddenWord[];
  rect: Rect;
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

function isSameLine(line: Rect, word: Rect): boolean {
  const smallerHeight = Math.min(rectHeight(line), rectHeight(word));
  const largerHeight = Math.max(rectHeight(line), rectHeight(word));
  return (
    verticalOverlap(line, word) >= SAME_LINE_MINIMUM_OVERLAP_RATIO * smallerHeight &&
    horizontalGap(line, word) <= MAXIMUM_WORD_GAP_IN_LINE_HEIGHTS * largerHeight
  );
}

function isSameBlock(block: Rect, line: Rect): boolean {
  const verticalGap = Math.max(line.top - block.bottom, block.top - line.bottom, 0);
  const horizontallyOverlap = Math.min(block.right, line.right) > Math.max(block.left, line.left);
  return horizontallyOverlap && verticalGap <= MAXIMUM_LINE_GAP_IN_HEIGHTS * rectHeight(line);
}

function groupWordsIntoLines(words: readonly HiddenWord[]): Line[] {
  const sortedWords = [...words].sort((first, second) => first.rect.top - second.rect.top);
  const lines: Line[] = [];
  for (const word of sortedWords) {
    const matchingLine = lines.find((line) => isSameLine(line.rect, word.rect));
    if (matchingLine === undefined) {
      lines.push({ words: [word], rect: word.rect });
    } else {
      matchingLine.words.push(word);
      matchingLine.rect = unionRects(matchingLine.rect, word.rect);
    }
  }
  return lines;
}

function groupLinesIntoBlocks(lines: readonly Line[]): Block[] {
  const sortedLines = [...lines].sort((first, second) => first.rect.top - second.rect.top);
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
  const sortedLines = [...block.lines].sort((first, second) => first.rect.top - second.rect.top);
  const lineTexts = sortedLines.map((line) =>
    [...line.words]
      .sort((first, second) => first.rect.left - second.rect.left)
      .map((word) => word.text)
      .join(' '),
  );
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
