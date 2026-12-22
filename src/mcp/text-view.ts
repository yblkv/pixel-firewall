// The text as a person reads it: pieces of visible text, without the markup of an accessibility snapshot.
// Every character of the view remembers where it came from in the original text, so a match found in
// the view can be cut out of the original. Matching ignores case and compatibility forms (NFKC), as the
// rules do, and it runs on each piece separately, so markup between two pieces is never cut.

// One character of the view. The positions are in the original text. A separator between two pieces
// has pieceIndex -1 and an empty range: it stands for the space that the text has between them.
export interface ViewCharacter {
  readonly start: number;
  readonly end: number;
  readonly pieceIndex: number;
}

// A piece of text in view coordinates: characters [viewStart, viewEnd).
export interface ViewPiece {
  readonly viewStart: number;
  readonly viewEnd: number;
}

export interface TextView {
  // The normalized text. text[i] is described by characters[i] (one entry per UTF-16 unit).
  readonly text: string;
  readonly characters: readonly ViewCharacter[];
  readonly pieces: readonly ViewPiece[];
}

// A range of the original text that is one piece. An escaped piece is the inside of a YAML double-quoted
// string, where \" and \\ and \n must be decoded before the text is read.
export interface TextSpan {
  readonly start: number;
  readonly end: number;
  readonly isEscaped: boolean;
}

// A match in the view: characters [start, end).
export interface ViewRange {
  readonly start: number;
  readonly end: number;
}

// One line of an accessibility snapshot: "- role \"name\" [ref=e4]: value". Groups: 1 indent, 2 role,
// 3 quoted name (with its leading space), 4 attributes, 5 the text after the colon (with its leading space).
// The d flag gives the position of every group, so the pieces can be cut from the original text.
const SNAPSHOT_NODE_LINE =
  /^(\s*)- ([a-z][\w-]*)((?: "(?:[^"\\]|\\.)*")?)((?: \[[^\]]*\])*)(?::(.*))?$/d;

// One unit of text: a character or a decoded escape, with the range it came from.
interface TextUnit {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

// Decodes the YAML escape at index. Returns the character and how many source characters it used.
function decodeEscape(
  source: string,
  index: number,
  limit: number,
): { value: string; length: number } {
  const kind = source[index + 1];
  const readHex = (digitCount: number): string | null => {
    const digits = source.slice(index + 2, index + 2 + digitCount);
    if (index + 2 + digitCount > limit || !/^[0-9a-fA-F]+$/.test(digits)) {
      return null;
    }
    return String.fromCodePoint(Number.parseInt(digits, 16));
  };
  if (kind === 'u') {
    const decodedCharacter = readHex(4);
    if (decodedCharacter !== null) {
      return { value: decodedCharacter, length: 6 };
    }
  }
  if (kind === 'x') {
    const decodedCharacter = readHex(2);
    if (decodedCharacter !== null) {
      return { value: decodedCharacter, length: 4 };
    }
  }
  if (kind === 'n' || kind === 't' || kind === 'r') {
    return { value: ' ', length: 2 };
  }
  // \" \\ \/ and any other escaped character stand for the character itself.
  const escapedCharacter = String.fromCodePoint(source.codePointAt(index + 1) ?? 0);
  return { value: escapedCharacter, length: 1 + escapedCharacter.length };
}

// Splits a span into units, one per code point, with escapes decoded when the span is escaped.
function unitsOf(source: string, span: TextSpan): TextUnit[] {
  const units: TextUnit[] = [];
  let index = span.start;
  while (index < span.end) {
    const character = String.fromCodePoint(source.codePointAt(index) ?? 0);
    if (span.isEscaped && character === '\\' && index + 1 < span.end) {
      const decoded = decodeEscape(source, index, span.end);
      units.push({ value: decoded.value, start: index, end: index + decoded.length });
      index += decoded.length;
    } else {
      units.push({ value: character, start: index, end: index + character.length });
      index += character.length;
    }
  }
  return units;
}

// Builds the view from the spans. Whitespace runs become one space, and leading or trailing spaces of a
// piece are dropped. Pieces are joined with a separator, so words of two pieces never run together.
function buildView(source: string, spans: readonly TextSpan[]): TextView {
  let text = '';
  const characters: ViewCharacter[] = [];
  const pieces: ViewPiece[] = [];

  for (const [pieceIndex, span] of spans.entries()) {
    const pieceFirst = characters.length;
    let pieceStart = -1;
    let pendingSpace: { start: number; end: number } | null = null;

    // Adds one normalized character. The first character of a piece gets the separator before it.
    const emit = (character: string, start: number, end: number): void => {
      if (characters.length === pieceFirst && pieceFirst > 0) {
        text += ' ';
        characters.push({ start: span.start, end: span.start, pieceIndex: -1 });
      }
      if (pieceStart === -1) {
        pieceStart = characters.length;
      }
      text += character;
      characters.push({ start, end, pieceIndex });
    };

    for (const unit of unitsOf(source, span)) {
      // Case and compatibility forms are normalized per character, the same way for the text and for
      // the phrases searched in it.
      const normalized = unit.value.normalize('NFKC').toLowerCase();
      for (const character of normalized) {
        if (/\s/u.test(character)) {
          pendingSpace =
            pendingSpace === null
              ? { start: unit.start, end: unit.end }
              : { start: pendingSpace.start, end: unit.end };
          continue;
        }
        if (pendingSpace !== null && characters.length > pieceFirst) {
          emit(' ', pendingSpace.start, pendingSpace.end);
        }
        pendingSpace = null;
        // A character can be longer than one UTF-16 unit; each unit gets the same range.
        for (let unitIndex = 0; unitIndex < character.length; unitIndex++) {
          emit(character[unitIndex] ?? '', unit.start, unit.end);
        }
      }
    }

    if (pieceStart !== -1) {
      pieces.push({ viewStart: pieceStart, viewEnd: characters.length });
    }
  }
  return { text, characters, pieces };
}

// Trims the whitespace at both ends of a range. Returns null when nothing is left.
function trimmedSpan(
  source: string,
  start: number,
  end: number,
  isEscaped: boolean,
): TextSpan | null {
  let trimmedStart = start;
  let trimmedEnd = end;
  while (trimmedStart < trimmedEnd && /\s/.test(source[trimmedStart] ?? '')) {
    trimmedStart++;
  }
  while (trimmedEnd > trimmedStart && /\s/.test(source[trimmedEnd - 1] ?? '')) {
    trimmedEnd--;
  }
  return trimmedStart < trimmedEnd ? { start: trimmedStart, end: trimmedEnd, isEscaped } : null;
}

// A span wrapped in double quotes is read without the quotes, and its inside is escaped text.
function unquotedSpan(source: string, span: TextSpan): TextSpan {
  const isQuoted =
    span.end - span.start >= 2 && source[span.start] === '"' && source[span.end - 1] === '"';
  return isQuoted ? { start: span.start + 1, end: span.end - 1, isEscaped: true } : span;
}

// The pieces of one snapshot line. A node line gives its quoted name and the text after its colon. Any
// other line is one piece, read as escaped text: the server writes some answers as JSON strings (for
// example the result of browser_evaluate), so \" and \n must be decoded there too.
function spansOfLine(source: string, lineStart: number, lineEnd: number, spans: TextSpan[]): void {
  const line = source.slice(lineStart, lineEnd);
  const match = SNAPSHOT_NODE_LINE.exec(line);
  const indices = match?.indices;
  if (match === null || indices === undefined) {
    const plain = trimmedSpan(source, lineStart, lineEnd, true);
    if (plain !== null) {
      spans.push(unquotedSpan(source, plain));
    }
    return;
  }

  // The quoted name: its quotes are not part of the text, and its escapes are decoded later.
  const nameGroup = match[3] ?? '';
  const nameIndices = indices[3];
  if (nameIndices !== undefined && nameGroup !== '') {
    const openingQuote = nameGroup.indexOf('"');
    spans.push({
      start: lineStart + nameIndices[0] + openingQuote + 1,
      end: lineStart + nameIndices[1] - 1,
      isEscaped: true,
    });
  }

  // The text after the colon: a quoted value is escaped, a plain value is read as it is.
  const valueIndices = indices[5];
  if (valueIndices !== undefined) {
    const valueStart = lineStart + valueIndices[0];
    const valueEnd = lineStart + valueIndices[1];
    const value = trimmedSpan(source, valueStart, valueEnd, false);
    if (value !== null) {
      spans.push(unquotedSpan(source, value));
    }
  }
}

// The pieces of a whole text, line by line. Lines end with \n, and a \r before it is not part of the line.
function spansOfText(source: string): TextSpan[] {
  const spans: TextSpan[] = [];
  let lineStart = 0;
  for (;;) {
    let lineEnd = source.indexOf('\n', lineStart);
    if (lineEnd === -1) {
      lineEnd = source.length;
    }
    let contentEnd = lineEnd;
    if (contentEnd > lineStart && source[contentEnd - 1] === '\r') {
      contentEnd--;
    }
    spansOfLine(source, lineStart, contentEnd, spans);
    if (lineEnd === source.length) {
      break;
    }
    lineStart = lineEnd + 1;
  }
  return spans;
}

// The view of a whole text, read as snapshot lines and other text.
export function viewOfText(source: string): TextView {
  return buildView(source, spansOfText(source));
}

// The view of a text that is one piece as it is, for example a phrase from a finding.
export function viewOfPlainText(source: string): TextView {
  return buildView(source, [{ start: 0, end: source.length, isEscaped: false }]);
}

// Finds every place where the phrase occurs in the view. The phrase is normalized the same way as the text.
// Overlapping occurrences are all reported.
export function findPhrase(view: TextView, phrase: string): ViewRange[] {
  const needle = viewOfPlainText(phrase).text;
  if (needle === '') {
    return [];
  }
  const ranges: ViewRange[] = [];
  let index = view.text.indexOf(needle);
  while (index !== -1) {
    ranges.push({ start: index, end: index + needle.length });
    index = view.text.indexOf(needle, index + 1);
  }
  return ranges;
}

// Finds every place where the phrase occurs when spaces are ignored on both sides. Hidden text is often split
// into pieces with no space between them (innerText joins paragraphs without one), so a space cannot be
// trusted to separate two words. The match is reported in view coordinates, from the first to the last
// character of the match.
export function findPhraseIgnoringSpaces(view: TextView, phrase: string): ViewRange[] {
  const needle = viewOfPlainText(phrase).text.replace(/ /g, '');
  if (needle === '') {
    return [];
  }
  let compactText = '';
  const viewIndexes: number[] = [];
  // The indexes are UTF-16 positions, the same as in view.text and in the characters list.
  for (let index = 0; index < view.text.length; index++) {
    const character = view.text[index] ?? '';
    if (character !== ' ') {
      compactText += character;
      viewIndexes.push(index);
    }
  }
  const ranges: ViewRange[] = [];
  let found = compactText.indexOf(needle);
  while (found !== -1) {
    const first = viewIndexes[found];
    const last = viewIndexes[found + needle.length - 1];
    if (first !== undefined && last !== undefined) {
      ranges.push({ start: first, end: last + 1 });
    }
    found = compactText.indexOf(needle, found + 1);
  }
  return ranges;
}

// True when the range is exactly one whole piece of text (its name, or its value, or a whole line).
export function isWholePiece(view: TextView, range: ViewRange): boolean {
  return view.pieces.some(
    (piece) => piece.viewStart === range.start && piece.viewEnd === range.end,
  );
}
