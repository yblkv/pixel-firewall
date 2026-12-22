import { describe, expect, it } from 'vitest';
import { MAXIMUM_STRIP_HEIGHT, planStrips, STRIP_OVERLAP } from '../../src/scan/strips.js';

describe('planStrips', () => {
  it('plans no strips for an empty document', () => {
    expect(planStrips(0, 0)).toEqual([]);
  });

  it('uses one strip for a page that fits in one strip', () => {
    expect(planStrips(0, 1)).toEqual([{ top: 0, height: 1 }]);
    expect(planStrips(0, MAXIMUM_STRIP_HEIGHT)).toEqual([{ top: 0, height: MAXIMUM_STRIP_HEIGHT }]);
  });

  it('adds a second strip that overlaps the first by 200 px', () => {
    expect(planStrips(0, MAXIMUM_STRIP_HEIGHT + 1)).toEqual([
      { top: 0, height: MAXIMUM_STRIP_HEIGHT },
      { top: MAXIMUM_STRIP_HEIGHT - STRIP_OVERLAP, height: STRIP_OVERLAP + 1 },
    ]);
  });

  it('cuts a 20000 px page into three strips that end exactly at the page end', () => {
    expect(planStrips(0, 20_000)).toEqual([
      { top: 0, height: 8000 },
      { top: 7800, height: 8000 },
      { top: 15600, height: 4400 },
    ]);
  });

  it('starts a range at its first row, not at 0', () => {
    expect(planStrips(5000, 5001)).toEqual([{ top: 5000, height: 1 }]);
  });

  it('covers every row of the document, for many heights', () => {
    for (let totalHeight = 1; totalHeight <= 20_000; totalHeight += 997) {
      const strips = planStrips(0, totalHeight);
      expect(strips[0]?.top).toBe(0);
      const lastStrip = strips[strips.length - 1];
      expect(lastStrip === undefined ? -1 : lastStrip.top + lastStrip.height).toBe(totalHeight);
      for (let index = 1; index < strips.length; index++) {
        const previous = strips[index - 1];
        const current = strips[index];
        // Strips that follow each other overlap by exactly the shared rows, and never leave a gap.
        expect(previous !== undefined && current !== undefined).toBe(true);
        if (previous !== undefined && current !== undefined) {
          expect(previous.top + previous.height - current.top).toBe(STRIP_OVERLAP);
        }
      }
    }
  });
});
