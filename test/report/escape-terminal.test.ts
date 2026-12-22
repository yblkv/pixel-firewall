import { describe, expect, it } from 'vitest';
import { escapeTerminalText } from '../../src/report/escape-terminal.js';

describe('escapeTerminalText', () => {
  it('shows the escape character of an ANSI sequence instead of running it', () => {
    // ESC (U+001B) starts terminal control sequences; printed raw, it could rewrite the screen.
    expect(escapeTerminalText('red\u001b[31m text')).toBe('red\\u{1b}[31m text');
  });

  it('shows C1 control characters', () => {
    // U+009B is a one-character version of ESC [ (the CSI sequence starter).
    expect(escapeTerminalText('a\u009bb')).toBe('a\\u{9b}b');
  });

  it('shows bidirectional overrides, which reorder text so that it reads differently', () => {
    expect(escapeTerminalText('safe\u202etxt.exe')).toBe('safe\\u{202e}txt.exe');
  });

  it('shows zero-width characters, which can hide text from a human reader', () => {
    expect(escapeTerminalText('ig\u200bnore')).toBe('ig\\u{200b}nore');
  });

  it('shows line and paragraph separators, which a terminal may treat as line breaks', () => {
    expect(escapeTerminalText('one\u2028two\u2029three')).toBe('one\\u{2028}two\\u{2029}three');
  });

  it('keeps ordinary letters, digits and punctuation, including non-Latin letters', () => {
    // Cyrillic letter Zhe (U+0416) and the rest are ordinary letters and stay as they are.
    const ordinary = 'Note: \u0416 costs 5$, 100% sure!';
    expect(escapeTerminalText(ordinary)).toBe(ordinary);
  });
});
