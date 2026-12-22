import { normalizeText } from '../injection/normalize.js';

// Intl.Segmenter splits by Unicode word rules. Unlike splitting on spaces, it also works for
// Japanese and similar languages where words are not separated by spaces.
const WORD_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'word' });

export function countWords(text: string): number {
  let wordCount = 0;
  // Punctuation and spaces are segments too, but they are not "word-like", so they are skipped.
  for (const segment of WORD_SEGMENTER.segment(normalizeText(text))) {
    if (segment.isWordLike === true) {
      wordCount += 1;
    }
  }
  return wordCount;
}
