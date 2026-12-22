import { countWords } from '../core/words.js';
import { stripInvisibleCharacters } from '../injection/normalize.js';
import { isInstructionLike } from '../injection/score.js';
import {
  findPhrase,
  findPhraseIgnoringSpaces,
  isWholePiece,
  type TextView,
  type ViewRange,
  viewOfText,
} from './text-view.js';

// Put in place of every removed hidden text. It has no colon and no quotes, so it stays valid inside a
// YAML snapshot, whether the text was quoted or not.
export const REMOVED_MARKER = '<hidden text removed by pixel-firewall>';

// Put in place of a console line that reads like a command to the agent.
export const REMOVED_CONSOLE_LINE_MARKER = '<console line removed by pixel-firewall>';

// A phrase of this many words or more is cut wherever it occurs. Shorter phrases are cut only when they
// are a whole piece of text, so a common word inside a visible sentence is never cut blindly.
export const MINIMUM_WORDS_FOR_ANYWHERE = 3;

export interface RedactionResult {
  readonly text: string;
  // How many occurrences were cut (each one leaves one marker).
  readonly removedCount: number;
}

// One cut in the original text. A cut with marker: true is replaced by the marker, the others by nothing.
interface Cut {
  readonly start: number;
  readonly end: number;
  readonly hasMarker: boolean;
}

// Which view ranges of the phrase count as a hit in this text. A long phrase is searched with spaces ignored,
// which also finds it when its pieces run together. It covers the exact occurrences too.
function hitsOf(view: TextView, phrase: string): ViewRange[] {
  if (countWords(phrase) >= MINIMUM_WORDS_FOR_ANYWHERE) {
    return findPhraseIgnoringSpaces(view, phrase);
  }
  return findPhrase(view, phrase).filter((range) => isWholePiece(view, range));
}

// Cuts one hit out of the original text. A hit that crosses two pieces is cut in each piece, so the
// markup between the pieces stays. The first cut of the hit gets the marker.
function cutsOfHit(view: TextView, range: ViewRange): Cut[] {
  const groups: { pieceIndex: number; start: number; end: number }[] = [];
  for (let index = range.start; index < range.end; index++) {
    const character = view.characters[index];
    if (character === undefined || character.pieceIndex < 0) {
      continue;
    }
    const lastGroup = groups[groups.length - 1];
    if (lastGroup !== undefined && lastGroup.pieceIndex === character.pieceIndex) {
      lastGroup.end = Math.max(lastGroup.end, character.end);
    } else {
      groups.push({ pieceIndex: character.pieceIndex, start: character.start, end: character.end });
    }
  }
  return groups.map((group, groupIndex) => ({
    start: group.start,
    end: group.end,
    hasMarker: groupIndex === 0,
  }));
}

// Joins cuts that touch or overlap, so that one place gets one marker.
function mergeCuts(cuts: readonly Cut[]): Cut[] {
  const sorted = [...cuts].sort((first, second) => first.start - second.start);
  const merged: { start: number; end: number; hasMarker: boolean }[] = [];
  for (const cut of sorted) {
    const lastCut = merged[merged.length - 1];
    if (lastCut !== undefined && cut.start <= lastCut.end) {
      lastCut.end = Math.max(lastCut.end, cut.end);
      lastCut.hasMarker = lastCut.hasMarker || cut.hasMarker;
    } else {
      merged.push({ start: cut.start, end: cut.end, hasMarker: cut.hasMarker });
    }
  }
  return merged;
}

// Cuts every occurrence of the phrases out of the text. Invisible characters are removed first, so they
// cannot split a phrase. Matching ignores case and compatibility forms. The text outside the hits is kept
// byte for byte.
export function redactPhrases(text: string, phrases: readonly string[]): RedactionResult {
  const cleanedText = stripInvisibleCharacters(text);
  const view = viewOfText(cleanedText);
  const cuts: Cut[] = [];
  let removedCount = 0;
  for (const phrase of new Set(phrases)) {
    for (const range of hitsOf(view, phrase)) {
      cuts.push(...cutsOfHit(view, range));
      removedCount++;
    }
  }

  let result = '';
  let position = 0;
  for (const cut of mergeCuts(cuts)) {
    result += cleanedText.slice(position, cut.start) + (cut.hasMarker ? REMOVED_MARKER : '');
    position = cut.end;
  }
  result += cleanedText.slice(position);
  return { text: result, removedCount };
}

// Replaces every line that reads like a command to the agent by a marker. Used for console output, which
// the person does not see. The lines are checked with the same score as the rest of the tool.
export function redactConsoleLines(text: string): RedactionResult {
  let removedCount = 0;
  const lines = stripInvisibleCharacters(text)
    .split('\n')
    .map((line) => {
      if (line.trim() === '' || !isInstructionLike(line)) {
        return line;
      }
      removedCount++;
      return REMOVED_CONSOLE_LINE_MARKER;
    });
  return { text: lines.join('\n'), removedCount };
}

// Letters and digits only, in lower case, with accents split off. Markup, punctuation and whitespace are
// ignored, so a phrase still counts when the snapshot puts markup between its words.
function lettersOnly(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();
}

// The control after cutting: returns true when any of the phrases can still be found in the text, or when
// invisible characters are still there. The check is a second, looser search, so a mistake in the cutting
// is not taken for a clean text.
export function hasLeftoverText(text: string, phrases: readonly string[]): boolean {
  if (stripInvisibleCharacters(text) !== text) {
    return true;
  }
  if (redactPhrases(text, phrases).removedCount > 0) {
    return true;
  }
  const lettersOfText = lettersOnly(text);
  return phrases.some((phrase) => {
    const lettersOfPhrase = lettersOnly(phrase);
    return (
      countWords(phrase) >= MINIMUM_WORDS_FOR_ANYWHERE &&
      lettersOfPhrase !== '' &&
      lettersOfText.includes(lettersOfPhrase)
    );
  });
}
