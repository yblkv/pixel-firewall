import { describe, expect, it } from 'vitest';
import { decodeForDisplay } from '../../src/xray/display-text.js';

describe('decodeForDisplay', () => {
  it('leaves ordinary text unchanged', () => {
    expect(decodeForDisplay('Buy this lamp, now!')).toBe('Buy this lamp, now!');
  });

  it('turns Unicode tag characters into the ASCII they stand for', () => {
    // U+E0049 is the tag form of "I", U+E0041 of "A".
    expect(decodeForDisplay(String.fromCodePoint(0xe0049, 0xe0041))).toBe('IA');
  });

  it('shows zero-width and bidi control characters as code points', () => {
    expect(decodeForDisplay('a\u200bb\u202ec')).toBe('a<U+200B>b<U+202E>c');
  });
});
