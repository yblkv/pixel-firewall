import { describe, expect, it } from 'vitest';
import type { Box } from '../../../src/core/finding.js';
import {
  MAXIMUM_CAPTURE_HEIGHT,
  MAXIMUM_CAPTURE_WIDTH,
  planCaptures,
} from '../../../src/dom/paint/plan-captures.js';

// The limits of the MCP proxy's captures (see plan-captures.ts).
function planCaptureBoxes(boxes: Box[]) {
  return planCaptures(boxes, {
    maximumWidth: MAXIMUM_CAPTURE_WIDTH,
    maximumHeight: MAXIMUM_CAPTURE_HEIGHT,
  });
}

function boxAt(x: number, y: number, width: number, height: number): Box {
  return { x, y, width, height };
}

describe('planCaptures', () => {
  it('takes a screen-sized capture: boxes a screen apart do not share one', () => {
    // The scan takes captures of the screen, so the limits are the screen's size.
    const screen = { maximumWidth: 1280, maximumHeight: 600 };
    const together = planCaptures([boxAt(40, 100, 300, 20), boxAt(40, 400, 300, 20)], screen);
    expect(together.captureBoxes).toEqual([boxAt(40, 100, 300, 320)]);
    const apart = planCaptures([boxAt(40, 100, 300, 20), boxAt(40, 900, 300, 20)], screen);
    expect(apart.captureBoxes).toEqual([boxAt(40, 100, 300, 20), boxAt(40, 900, 300, 20)]);
    expect(apart.captureIndexOf).toEqual([0, 1]);
  });

  it('captures close lines together, as one picture', () => {
    const plan = planCaptureBoxes([boxAt(40, 100, 300, 16), boxAt(40, 120, 200, 16)]);
    expect(plan.captureBoxes).toEqual([boxAt(40, 100, 300, 36)]);
    expect(plan.captureIndexOf).toEqual([0, 0]);
  });

  it('captures texts that are far apart separately, and keeps the order of the requested boxes', () => {
    const plan = planCaptureBoxes([boxAt(40, 20000, 300, 16), boxAt(40, 100, 300, 16)]);
    expect(plan.captureBoxes).toEqual([boxAt(40, 100, 300, 16), boxAt(40, 20000, 300, 16)]);
    expect(plan.captureIndexOf).toEqual([1, 0]);
  });

  it('lets all the texts of a long page share one tall capture, as long as they fit its height', () => {
    // Far below the first screen of a 22000 px page: one capture costs seconds, so the fewer the better.
    const plan = planCaptureBoxes([
      boxAt(40, 17000, 300, 16),
      boxAt(40, 17000 + MAXIMUM_CAPTURE_HEIGHT - 100, 300, 16),
    ]);
    expect(plan.captureBoxes).toHaveLength(1);
    expect(plan.captureIndexOf).toEqual([0, 0]);
  });

  it('splits texts once they would not fit the maximum height', () => {
    const plan = planCaptureBoxes([
      boxAt(40, 0, 300, 16),
      boxAt(40, MAXIMUM_CAPTURE_HEIGHT + 100, 300, 16),
    ]);
    expect(plan.captureBoxes).toHaveLength(2);
    expect(plan.captureIndexOf).toEqual([0, 1]);
  });

  it('splits a row that is wider than the maximum width', () => {
    const left = boxAt(0, 100, 600, 16);
    const right = boxAt(MAXIMUM_CAPTURE_WIDTH - 100, 100, 300, 16);
    const plan = planCaptureBoxes([left, right]);
    expect(plan.captureBoxes).toHaveLength(2);
    expect(plan.captureIndexOf).toEqual([0, 1]);
  });

  it('gives a box larger than the maximum height a capture of its own', () => {
    const tall = boxAt(0, 0, 300, MAXIMUM_CAPTURE_HEIGHT + 500);
    const plan = planCaptureBoxes([tall]);
    expect(plan.captureBoxes).toEqual([tall]);
    expect(plan.captureIndexOf).toEqual([0]);
  });

  it('plans nothing for no boxes', () => {
    expect(planCaptureBoxes([])).toEqual({ captureBoxes: [], captureIndexOf: [] });
  });
});
