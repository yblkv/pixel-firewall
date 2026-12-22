// Unicode tags (U+E0020..U+E007E) mirror ASCII letters and digits. A command hidden in them reads as
// nothing on screen, so the X-ray shows the ASCII it stands for.
const TAG_FIRST_CODE_POINT = 0xe0020;
const TAG_LAST_CODE_POINT = 0xe007e;
const TAG_TO_ASCII_OFFSET = 0xe0000;
// Format and control characters (zero-width joiners, bidi marks, line breaks) are invisible or hard to
// read. They are shown as <U+XXXX> so that a reader can see that they are there.
const INVISIBLE_CHARACTER_PATTERN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

// Turns hidden text into text a reader can see. The result is for display only: the findings keep the
// original text.
export function decodeForDisplay(text: string): string {
  let decoded = '';
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint >= TAG_FIRST_CODE_POINT && codePoint <= TAG_LAST_CODE_POINT) {
      decoded += String.fromCodePoint(codePoint - TAG_TO_ASCII_OFFSET);
    } else if (INVISIBLE_CHARACTER_PATTERN.test(character)) {
      decoded += `<U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}>`;
    } else {
      decoded += character;
    }
  }
  return decoded;
}
