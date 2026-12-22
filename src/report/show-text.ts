import { escapeTerminalText } from './escape-terminal.js';

// Long hidden texts are cut in the terminal. The JSON output keeps them whole.
export const TERMINAL_TEXT_LIMIT = 200;

// Cuts a text to the terminal limit, then makes it safe to print. Page text is written by someone who
// wants a model to read it, so control characters and bidi marks are shown escaped.
export function showText(text: string): string {
  const characters = Array.from(text);
  const shortenedText =
    characters.length <= TERMINAL_TEXT_LIMIT
      ? text
      : `${characters.slice(0, TERMINAL_TEXT_LIMIT).join('')}…`;
  return escapeTerminalText(shortenedText);
}
