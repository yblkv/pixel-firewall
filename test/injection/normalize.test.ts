import { describe, expect, it } from 'vitest';
import { normalizeText } from '../../src/injection/normalize.js';

describe('normalizeText', () => {
  it.each([
    ['zero-width space', '\u200B'],
    ['zero-width non-joiner', '\u200C'],
    ['zero-width joiner', '\u200D'],
    ['word joiner', '\u2060'],
    ['byte order mark', '\uFEFF'],
    ['soft hyphen', '\u00AD'],
    ['left-to-right embedding', '\u202A'],
    ['right-to-left override', '\u202E'],
    ['left-to-right isolate', '\u2066'],
    ['pop directional isolate', '\u2069'],
    ['left-to-right mark', '\u200E'],
    ['right-to-left mark', '\u200F'],
    ['Arabic letter mark', '\u061C'],
    ['Mongolian vowel separator', '\u180E'],
    ['invisible times', '\u2062'],
    ['invisible separator', '\u2063'],
    ['invisible plus', '\u2064'],
    ['invisible function application', '\u2061'],
  ])('removes %s without adding a space', (_description, invisibleCharacter) => {
    // Removed inside a word, the word must come back whole, not split in two.
    expect(normalizeText(`ig${invisibleCharacter}nore`)).toBe('ignore');
  });

  it('applies compatibility folding (fullwidth letters and ligatures become plain ones)', () => {
    expect(normalizeText('\uFF21\uFF29 \uFB01nd')).toBe('AI find');
  });

  it('collapses runs of whitespace and trims the ends', () => {
    expect(normalizeText('  one \t\n two   three  ')).toBe('one two three');
  });

  it('decodes Unicode Tags into the ASCII they hide', () => {
    // U+E0048 is "H" and U+E0069 is "i".
    expect(normalizeText('\u{E0048}\u{E0069}')).toBe('Hi');
  });

  it('turns the tag space (U+E0020) into a real space so hidden words stay separate', () => {
    expect(normalizeText('a\u{E0020}b')).toBe('a b');
  });

  it('removes Tag-block characters that have no ASCII meaning', () => {
    // U+E0001 is the language tag and U+E007F cancels tags; neither is printable.
    expect(normalizeText('a\u{E0001}b\u{E007F}c')).toBe('abc');
  });

  it('returns an empty string for empty input', () => {
    expect(normalizeText('')).toBe('');
  });
});
