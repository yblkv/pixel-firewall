import type { Box, Finding } from '../core/finding.js';
import { normalizeText } from '../injection/normalize.js';
import { isInstructionLike } from '../injection/score.js';

// A finding together with the block it belongs to. The block key is unique per frame and block.
export interface LocatedFinding {
  readonly blockKey: string;
  readonly finding: Finding;
}

// Joins neighbouring findings of the same rule inside one block, pieces in order. Without this, an
// attacker can split a hidden sentence over several <span>s: each piece would be shorter than the
// sentence limit. Pieces are joined without a separator, as the DOM text is: "ig" + "nore" is one word.
export function mergeAdjacentFindings(located: readonly LocatedFinding[]): Finding[] {
  const groups: LocatedFinding[][] = [];
  for (const item of located) {
    const lastGroup = groups[groups.length - 1];
    const lastItem = lastGroup?.[lastGroup.length - 1];
    if (
      lastGroup !== undefined &&
      lastItem !== undefined &&
      lastItem.blockKey === item.blockKey &&
      lastItem.finding.rule === item.finding.rule
    ) {
      lastGroup.push(item);
    } else {
      groups.push([item]);
    }
  }
  return groups.map((group) =>
    combineFindings(
      group.map((item) => item.finding),
      '',
    ),
  );
}

// A command can also be split over neighbouring blocks, for example one word per <div>. Each piece alone
// is too short for the sentence rule, so the run of neighbours with the same rule is searched for the pieces
// that read as one command. A piece that is a command by itself stays a finding of its own, and it does not
// stop the pieces after it from being joined. A hidden menu of short items stays as separate findings.

// The longest stretch of pieces that is joined into one command. A command split over more pieces than this is
// not expected, and a longer search would cost too much on a page with many pieces.
const MAXIMUM_PIECES_PER_COMMAND = 12;

export function joinSplitCommands(findings: readonly Finding[]): Finding[] {
  const runs: Finding[][] = [];
  for (const finding of findings) {
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun[0]?.rule === finding.rule) {
      lastRun.push(finding);
    } else {
      runs.push([finding]);
    }
  }
  return runs.flatMap(joinCommandsInRun);
}

// Walks one run from its start. At each piece, the longest stretch that starts there and reads as a command
// is joined; when there is none, the piece is kept as it is.
function joinCommandsInRun(run: readonly Finding[]): Finding[] {
  const result: Finding[] = [];
  const texts = run.map((piece) => piece.text);
  let start = 0;
  while (start < run.length) {
    const end = endOfLongestCommand(texts, start);
    if (end === -1) {
      const piece = run[start];
      if (piece !== undefined) {
        result.push(piece);
      }
      start++;
    } else {
      result.push(combineFindings(run.slice(start, end), ' '));
      start = end;
    }
  }
  return result;
}

// The end (exclusive) of the longest stretch of texts that starts at start, reads as one command, and has no text
// that is a command by itself. Returns -1 when no stretch of at least two texts does. Shared by the joining of
// findings and by the choice of the texts that are checked by their screenshots (see resolve-pending.ts).
export function endOfLongestCommand(texts: readonly string[], start: number): number {
  const first = texts[start];
  if (first === undefined || isInstructionLike(first)) {
    return -1;
  }
  let end = -1;
  const limit = Math.min(texts.length, start + MAXIMUM_PIECES_PER_COMMAND);
  for (let candidateEnd = start + 2; candidateEnd <= limit; candidateEnd++) {
    const stretch = texts.slice(start, candidateEnd);
    // A longer stretch contains this piece too, so the search can stop here.
    if (stretch.some((piece) => isInstructionLike(piece))) {
      break;
    }
    if (isInstructionLike(normalizeText(stretch.join(' ')))) {
      end = candidateEnd;
    }
  }
  return end;
}

// Makes one finding from pieces of the same rule. The pieces are joined with the given separator, and
// the text is normalized. The box covers all pieces.
function combineFindings(pieces: readonly Finding[], separator: string): Finding {
  const [first] = pieces;
  // Groups are never empty: each one is created with an item.
  if (first === undefined) {
    throw new Error('A finding group cannot be empty');
  }
  const boxes = pieces.flatMap((piece) => (piece.box === null ? [] : [piece.box]));
  return {
    channel: first.channel,
    rule: first.rule,
    text: normalizeText(pieces.map((piece) => piece.text).join(separator)),
    isCommonUiPattern: pieces.every((piece) => piece.isCommonUiPattern),
    evidence: first.evidence,
    box: unionOfBoxes(boxes),
  };
}

function unionOfBoxes(boxes: readonly Box[]): Box | null {
  const [firstBox] = boxes;
  if (firstBox === undefined) {
    return null;
  }
  let left = firstBox.x;
  let top = firstBox.y;
  let right = firstBox.x + firstBox.width;
  let bottom = firstBox.y + firstBox.height;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}
