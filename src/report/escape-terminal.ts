// Characters that change what a terminal shows or how text is read: control codes (ESC starts escape
// sequences that can rewrite the screen), bidirectional overrides (they reorder text so that a
// command looks harmless), zero-width and other format characters, and line or paragraph separators.
const HOSTILE_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

// The text comes from a web page or an image, so it is written by someone who wants to be read by a
// model and not by a person. Such characters are shown as \u{hex} instead of being printed.
export function escapeTerminalText(text: string): string {
  return text.replace(HOSTILE_CHARACTERS, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return `\\u{${codePoint.toString(16)}}`;
  });
}
