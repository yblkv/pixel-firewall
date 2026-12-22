import { describe, expect, it } from 'vitest';
import type { Box } from '../../src/core/finding.js';
import { mergeTextureAreas } from '../../src/scan/texture-areas.js';

describe('mergeTextureAreas', () => {
  it('keeps separate areas apart', () => {
    const areas: Box[] = [
      { x: 0, y: 0, width: 10, height: 10 },
      { x: 100, y: 100, width: 10, height: 10 },
    ];
    expect(mergeTextureAreas(areas)).toHaveLength(2);
  });

  it('joins two overlapping pieces of one photo into their bounding box', () => {
    const merged = mergeTextureAreas([
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 50, y: 80, width: 100, height: 100 },
    ]);
    expect(merged).toEqual([{ x: 0, y: 0, width: 150, height: 180 }]);
  });

  it('joins boxes that touch edge to edge', () => {
    const merged = mergeTextureAreas([
      { x: 0, y: 0, width: 10, height: 10 },
      { x: 10, y: 0, width: 10, height: 10 },
    ]);
    expect(merged).toEqual([{ x: 0, y: 0, width: 20, height: 10 }]);
  });

  it('joins a chain where a later box links two earlier ones', () => {
    // The first and the last box do not touch; the middle box touches both.
    const merged = mergeTextureAreas([
      { x: 0, y: 0, width: 10, height: 10 },
      { x: 300, y: 0, width: 10, height: 10 },
      { x: 9, y: 0, width: 300, height: 10 },
    ]);
    expect(merged).toEqual([{ x: 0, y: 0, width: 310, height: 10 }]);
  });

  it('returns nothing for no areas', () => {
    expect(mergeTextureAreas([])).toEqual([]);
  });
});
