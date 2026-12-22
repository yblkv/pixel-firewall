import { describe, expect, it } from 'vitest';
import type { HiddenWord } from '../../src/pixels/hidden-words.js';
import { groupWordsIntoBlocks } from '../../src/pixels/text-groups.js';

// A word of the given text in a box 10 px tall. Contrast is the same for all words here.
function wordAt(text: string, left: number, top: number, width = 40): HiddenWord {
  return {
    text,
    rect: { left, top, right: left + width, bottom: top + 10 },
    contrastRatio: 1.04,
    isOnPaper: true,
  };
}

describe('groupWordsIntoBlocks', () => {
  it('joins words of one line in reading order, whatever the input order', () => {
    const groups = groupWordsIntoBlocks([
      wordAt('lamp', 100, 0),
      wordAt('desk', 50, 0),
      wordAt('the', 0, 0),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.text).toBe('the desk lamp');
  });

  it('puts lines that are close together into one finding', () => {
    const groups = groupWordsIntoBlocks([wordAt('first', 0, 0), wordAt('second', 0, 12)]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.text).toBe('first second');
  });

  it('keeps lines far apart as separate findings', () => {
    const groups = groupWordsIntoBlocks([wordAt('top', 0, 0), wordAt('bottom', 0, 200)]);

    expect(groups.map((group) => group.text)).toEqual(['top', 'bottom']);
  });

  it('keeps words far apart on one row as separate findings', () => {
    // A gap of 300 px is far more than two word heights, so the words belong to different columns.
    const groups = groupWordsIntoBlocks([wordAt('left', 0, 0), wordAt('right', 400, 0)]);

    expect(groups.map((group) => group.text)).toEqual(['left', 'right']);
  });

  it('reports the highest word contrast of the group', () => {
    const groups = groupWordsIntoBlocks([
      { ...wordAt('weak', 0, 0), contrastRatio: 1.02 },
      { ...wordAt('strong', 60, 0), contrastRatio: 1.16 },
    ]);

    expect(groups[0]?.contrastRatio).toBe(1.16);
  });

  it('returns no groups for no words', () => {
    expect(groupWordsIntoBlocks([])).toEqual([]);
  });
});
