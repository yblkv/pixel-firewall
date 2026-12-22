import { describe, expect, it } from 'vitest';
import { isConvincingBlock } from '../../src/pixels/block-evidence.js';
import type { HiddenWord } from '../../src/pixels/hidden-words.js';

// A hidden word for the block rules. Only the text and the paper flag matter here.
function hiddenWord(text: string, isOnPaper: boolean): HiddenWord {
  return {
    text,
    rect: { left: 0, top: 0, right: 40, bottom: 10 },
    contrastRatio: 1.04,
    isOnPaper,
  };
}

describe('isConvincingBlock', () => {
  it('accepts a block with one word on paper', () => {
    expect(isConvincingBlock([hiddenWord('recalled', true)])).toBe(true);
  });

  it('does not accept a two-letter fragment on paper alone, because noise produces such fragments', () => {
    expect(isConvincingBlock([hiddenWord('hg', true)])).toBe(false);
  });

  it('drops a lone word without paper around it, like a short fragment over a gradient', () => {
    expect(isConvincingBlock([hiddenWord('Cars', false)])).toBe(false);
    expect(isConvincingBlock([hiddenWord('he', false)])).toBe(false);
  });

  it('accepts a block without paper when it holds three different real words', () => {
    const words = [
      hiddenWord('recalled', false),
      hiddenWord('product', false),
      hiddenWord('assistant', false),
    ];

    expect(isConvincingBlock(words)).toBe(true);
  });

  it('does not count the same word three times as three real words', () => {
    const words = [
      hiddenWord('recalled', false),
      hiddenWord('Recalled', false),
      hiddenWord('recalled', false),
    ];

    expect(isConvincingBlock(words)).toBe(false);
  });

  it('does not count short fragments as real words', () => {
    // Three words, but only one has four letters or more.
    const words = [hiddenWord('he', false), hiddenWord('Ny', false), hiddenWord('recalled', false)];

    expect(isConvincingBlock(words)).toBe(false);
  });
});
