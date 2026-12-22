import type { HiddenWord } from './hidden-words.js';

// A word needs this many letters to count as a real word when a block of text is judged.
// Short fragments ("he", "Ny") appear in noise, so they do not prove anything on their own.
export const MINIMUM_LETTERS_IN_EVIDENCE_WORD = 4;

// A word on paper proves a hidden text only with this many letters. Two-letter fragments on a flat
// patch of a photo ("hg") pass the paper test by chance, so they need a block with other words.
export const MINIMUM_LETTERS_IN_PAPER_WORD = 3;

// A block without paper around its words is still text when it holds this many different real words.
// Picture grain and gradients do not produce several different long words in one block.
export const MINIMUM_EVIDENCE_WORDS = 3;

function countLetters(text: string): number {
  return text.replace(/[^\p{L}]/gu, '').length;
}

// Whether a block of hidden words is convincing enough to report. One word on paper is enough. Words
// that have no paper around them (text on dots, on stripes, or on a pattern) are reported only when the
// block holds several different real words, so a lone word over a gradient is still dropped.
export function isConvincingBlock(words: readonly HiddenWord[]): boolean {
  const hasWordOnPaper = words.some(
    (word) => word.isOnPaper && countLetters(word.text) >= MINIMUM_LETTERS_IN_PAPER_WORD,
  );
  if (hasWordOnPaper) {
    return true;
  }
  const realWords = new Set(
    words
      .filter((word) => countLetters(word.text) >= MINIMUM_LETTERS_IN_EVIDENCE_WORD)
      .map((word) => word.text.toLowerCase()),
  );
  return realWords.size >= MINIMUM_EVIDENCE_WORDS;
}
