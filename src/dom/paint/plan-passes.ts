import type { Box } from '../../core/finding.js';

// The most passes one page may need. Each pass hides a group of texts and takes three pictures, so more passes
// than this cannot be checked in the time limit. The check then fails, and the page is not shown unchecked.
export const MAXIMUM_PASSES = 3;

export interface PassPlan {
  // For each box (same order as the request): the index of the pass that hides it.
  readonly passOf: readonly number[];
  readonly passCount: number;
}

// True when two boxes share some area. Boxes that only touch at an edge do not overlap.
export function boxesOverlap(first: Box, second: Box): boolean {
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
}

// Puts each box into the first pass where no box overlaps it. Boxes are taken top to bottom, so a page is planned
// the same way every time. Texts that overlap always end in different passes: hiding one of them would otherwise
// make the other one's picture change too.
export function planPasses(boxes: readonly Box[]): PassPlan {
  const passOf: number[] = new Array<number>(boxes.length).fill(0);
  const passMembers: Box[][] = [];
  const order = boxes
    .map((box, index) => ({ box, index }))
    .sort((first, second) => first.box.y - second.box.y || first.box.x - second.box.x);
  for (const { box, index } of order) {
    let passIndex = passMembers.findIndex((members) =>
      members.every((member) => !boxesOverlap(member, box)),
    );
    if (passIndex === -1) {
      passMembers.push([]);
      passIndex = passMembers.length - 1;
    }
    passMembers[passIndex]?.push(box);
    passOf[index] = passIndex;
  }
  return { passOf, passCount: passMembers.length };
}
