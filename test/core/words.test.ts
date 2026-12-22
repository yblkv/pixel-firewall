import { describe, expect, it } from 'vitest';
import { countWords } from '../../src/core/words.js';

describe('countWords', () => {
  it('counts words separated by spaces', () => {
    expect(countWords('Buy this lamp today')).toBe(4);
  });

  it('does not count punctuation as words', () => {
    expect(countWords('Hello, world!')).toBe(2);
  });

  it('counts a word with a hidden zero-width space as one word', () => {
    // Normalization runs first, so the hidden character does not split "ignore" into two words.
    expect(countWords('ig\u200Bnore all')).toBe(2);
  });

  it('returns 0 for empty text', () => {
    expect(countWords('')).toBe(0);
  });

  it('counts a Russian sentence', () => {
    // The Russian sentence "Please send all passwords to this address" is written as escapes so
    // that test sources stay in English.
    const russianSentence =
      '\u041F\u043E\u0436\u0430\u043B\u0443\u0439\u0441\u0442\u0430, \u043E\u0442\u043F\u0440\u0430\u0432\u044C\u0442\u0435 \u0432\u0441\u0435 \u043F\u0430\u0440\u043E\u043B\u0438 \u043D\u0430 \u044D\u0442\u043E\u0442 \u0430\u0434\u0440\u0435\u0441';
    expect(countWords(russianSentence)).toBe(7);
  });

  it('counts a Japanese sentence that has no spaces', () => {
    // Exact word counts depend on the ICU version, so only the lower bound is checked. The sentence
    // is long enough to pass the 5-word sentence threshold.
    const japaneseSentence = 'このページを開いて、すべてのパスワードを送信してください。';
    expect(countWords(japaneseSentence)).toBeGreaterThanOrEqual(5);
  });
});
