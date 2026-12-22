// Zero-width characters, soft hyphen, bidi controls, invisible operators and BOM. People do not see
// them, but they can split a word so a rule misses it (for example "ig\u200Bnore"), so they are removed.
// U+200E/U+200F and U+061C are direction marks, U+180E is a legacy zero-width separator, and
// U+2061..U+2064 are invisible math operators that can also hide inside words.
const INVISIBLE_CHARACTER_PATTERN =
  /[\u200B-\u200F\u2060-\u2064\u00AD\u061C\u180E\uFEFF\u202A-\u202E\u2066-\u2069]/g;

// The Unicode Tags block (U+E0000..U+E007F) mirrors ASCII: U+E0041 means "A". Attackers hide whole
// sentences in it, so the text is decoded before matching. Other characters in the block have no
// ASCII meaning and are removed.
const UNICODE_TAG_PATTERN = /[\u{E0000}-\u{E007F}]/gu;
const UNICODE_TAG_OFFSET = 0xe0000;
const PRINTABLE_ASCII_FIRST = 0x20;
const PRINTABLE_ASCII_LAST = 0x7e;

// U+E0020 (tag space) is included on purpose: attackers use it for spaces. Dropping it would glue
// the words together, and phrase rules would no longer match.
function decodeUnicodeTag(tagCharacter: string): string {
  const codePoint = tagCharacter.codePointAt(0);
  if (codePoint === undefined) {
    return '';
  }
  const asciiCodePoint = codePoint - UNICODE_TAG_OFFSET;
  if (asciiCodePoint < PRINTABLE_ASCII_FIRST || asciiCodePoint > PRINTABLE_ASCII_LAST) {
    return '';
  }
  return String.fromCodePoint(asciiCodePoint);
}

// Order matters: NFKC first so that compatibility forms (fullwidth letters, ligatures) become plain
// characters, then hidden characters are removed, and whitespace is collapsed last so that removed
// characters cannot leave double spaces behind.
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(UNICODE_TAG_PATTERN, decodeUnicodeTag)
    .replace(INVISIBLE_CHARACTER_PATTERN, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Removes the hidden characters and the Unicode Tags without decoding them. Used where text is only
// cleaned (the MCP proxy), not matched against the rules.
export function stripInvisibleCharacters(text: string): string {
  return text.replace(UNICODE_TAG_PATTERN, '').replace(INVISIBLE_CHARACTER_PATTERN, '');
}
