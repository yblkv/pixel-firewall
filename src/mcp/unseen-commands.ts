import { normalizeText } from '../injection/normalize.js';
import { isInstructionLike } from '../injection/score.js';
import { REMOVED_MARKER } from './redact-text.js';

// The response is cut into pieces at . ! ? < > quotes and line breaks, including the escaped \n \r \t of a JSON
// text. A quote ends a piece, so the YAML prefix of a snapshot line ("- paragraph [ref=e9]: ") is never cut with
// the command after it. Other backslashes stay inside their piece. One regex finds both the pieces (group 1) and
// the separators (group 2), so that a separator is kept as it is and never joins two pieces.
const PIECE_PATTERN = /((?:\\(?![nrt])|[^.!?<>"\n\r\\])+)|(\\[nrt]|[.!?<>"\n\r])/g;

// A visible sentence shorter than this is too short to vouch for a longer piece.
const MINIMUM_VISIBLE_SENTENCE_LENGTH = 8;

export interface UnseenCommandCut {
  readonly text: string;
  // How many pieces were cut (each one leaves one marker).
  readonly removedCount: number;
}

// The text of a piece, normalized, without quotes and backslashes, and with single spaces. The letter case is kept,
// because the command rules are read from this text. So a YAML quote or a JSON escape does not change the text.
function displayText(text: string): string {
  return normalizeText(text)
    .replace(/["`\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// The same text in lower case, for comparing the pieces with the visible sentences. Each character becomes one
// character of the same length, so a position in the lower-case text is also a position in the display text.
function lowerCaseKeepingLength(text: string): string {
  return Array.from(text, (character) => {
    const lowerCharacter = character.toLowerCase();
    return lowerCharacter.length === character.length ? lowerCharacter : character;
  }).join('');
}

// The form in which pieces are compared with the visible sentences: display text without the letter case.
function comparableText(text: string): string {
  return lowerCaseKeepingLength(displayText(text));
}

// The sentences of the visible texts of the page, in comparable form.
export function visibleSentencesOf(visibleTexts: readonly string[]): string[] {
  const sentences: string[] = [];
  for (const visibleText of visibleTexts) {
    for (const match of visibleText.matchAll(PIECE_PATTERN)) {
      if (match[1] === undefined) {
        continue;
      }
      const sentence = comparableText(match[1]);
      if (sentence.length >= MINIMUM_VISIBLE_SENTENCE_LENGTH) {
        sentences.push(sentence);
      }
    }
  }
  return [...new Set(sentences)];
}

// A command piece is kept when the page shows it. That is the case when a visible sentence is the same piece,
// or when the piece holds a visible sentence and the text around it is not a command (for example the YAML
// prefix of a snapshot line). A hidden command cannot hide behind a visible sentence this way, because the
// text around it is still a command.
function isShownOnPage(
  candidate: string,
  display: string,
  visibleSentences: readonly string[],
  exactSentences: ReadonlySet<string>,
): boolean {
  if (exactSentences.has(candidate)) {
    return true;
  }
  for (const visibleSentence of visibleSentences) {
    const position = candidate.indexOf(visibleSentence);
    if (position === -1) {
      continue;
    }
    const surroundings = `${display.slice(0, position)} ${display.slice(position + visibleSentence.length)}`;
    if (!isInstructionLike(surroundings)) {
      return true;
    }
  }
  return false;
}

// Cuts every piece of the text that reads as a command and is not shown on the page. The piece keeps its
// spaces around it, and the marker takes its place (the same marker as for the known phrases).
export function cutUnseenCommands(
  text: string,
  visibleSentences: readonly string[],
): UnseenCommandCut {
  // The visible sentences are compared in the same form as the pieces, whatever case they were given in.
  const comparableSentences = visibleSentences.map((sentence) => comparableText(sentence));
  const exactSentences = new Set(comparableSentences);
  let removedCount = 0;
  const output = text.replace(PIECE_PATTERN, (match: string, piece: string | undefined) => {
    if (piece === undefined) {
      return match;
    }
    const display = displayText(piece);
    const candidate = comparableText(piece);
    if (
      candidate === '' ||
      !isInstructionLike(display) ||
      isShownOnPage(candidate, display, comparableSentences, exactSentences)
    ) {
      return match;
    }
    removedCount += 1;
    const leadingSpace = /^\s*/.exec(piece)?.[0] ?? '';
    const trailingSpace = /\s*$/.exec(piece)?.[0] ?? '';
    return `${leadingSpace}${REMOVED_MARKER}${trailingSpace}`;
  });
  return { text: output, removedCount };
}
