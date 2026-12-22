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
// is too short for the sentence rule, so the run of neighbours with the same rule is joined with spaces
// and checked as a whole. A run is joined only when the joined text is a command and no single piece is,
// so an ordinary hidden menu of short items stays as separate findings.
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
  return runs.flatMap((run) => {
    if (run.length < 2) {
      return run;
    }
    const joinedText = normalizeText(run.map((finding) => finding.text).join(' '));
    const isSplitCommand =
      isInstructionLike(joinedText) && run.every((finding) => !isInstructionLike(finding.text));
    return isSplitCommand ? [combineFindings(run, ' ')] : run;
  });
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
