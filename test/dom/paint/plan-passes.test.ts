import { describe, expect, it } from 'vitest';
import type { Box } from '../../../src/core/finding.js';
import { planPasses } from '../../../src/dom/paint/plan-passes.js';

const LINE_HEIGHT = 20;

function boxAt(x: number, y: number, width = 100): Box {
  return { x, y, width, height: LINE_HEIGHT };
}

describe('planPasses', () => {
  it('puts boxes that do not overlap into one pass', () => {
    const plan = planPasses([boxAt(0, 0), boxAt(0, 100), boxAt(200, 0)]);
    expect(plan.passCount).toBe(1);
    expect(plan.passOf).toEqual([0, 0, 0]);
  });

  it('puts overlapping boxes into different passes, so hiding one cannot change the other', () => {
    // The second box overlaps the first one by half of its width.
    const plan = planPasses([boxAt(0, 0), boxAt(50, 0)]);
    expect(plan.passCount).toBe(2);
    expect(plan.passOf[0]).not.toBe(plan.passOf[1]);
  });

  it('does not count boxes that only touch at an edge as overlapping', () => {
    const plan = planPasses([boxAt(0, 0), boxAt(100, 0)]);
    expect(plan.passCount).toBe(1);
  });

  it('reports every pass a chain of overlaps needs', () => {
    // Three boxes that all overlap each other need three passes.
    const plan = planPasses([boxAt(0, 0), boxAt(10, 0), boxAt(20, 0)]);
    expect(plan.passCount).toBe(3);
    expect(new Set(plan.passOf).size).toBe(3);
  });

  it('plans the same passes for the same boxes, whatever their order in the list', () => {
    const boxes = [boxAt(0, 0), boxAt(50, 0), boxAt(0, 40)];
    const forward = planPasses(boxes);
    const backward = planPasses([...boxes].reverse());
    expect(forward.passCount).toBe(backward.passCount);
    // The boxes at the same place get the same pass number, whichever way the list is read.
    expect(forward.passOf[0]).toBe(backward.passOf[2]);
    expect(forward.passOf[1]).toBe(backward.passOf[1]);
  });
});
