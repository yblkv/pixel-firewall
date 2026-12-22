// Test helper: hides ASCII text in Unicode Tags the way ASCII smuggling does. Each ASCII character
// is moved up by 0xE0000, so "A" becomes U+E0041. Spaces become U+E0020.
export function encodeAsUnicodeTags(asciiText: string): string {
  return [...asciiText]
    .map((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return String.fromCodePoint(0xe0000 + codePoint);
    })
    .join('');
}
