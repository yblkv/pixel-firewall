import { describe, expect, it } from 'vitest';
import { paintAreasForFinding } from '../../src/pixels/paint-areas.js';

describe('paintAreasForFinding', () => {
  it('keeps only the finding box when no weak region touches it', () => {
    const box = { left: 40, top: 100, right: 120, bottom: 115 };
    const farRegion = { left: 300, top: 0, right: 400, bottom: 50 };

    expect(paintAreasForFinding(box, [farRegion])).toEqual([box]);
  });

  it('extends the box across the whole width of a touching weak region, at the box rows', () => {
    // OCR read only "Note" and "recalled", but the faint words between them are in the same
    // weak region. The paint area must reach across the whole region, so the line goes.
    const box = { left: 40, top: 100, right: 120, bottom: 115 };
    const weakRegion = { left: 20, top: 90, right: 500, bottom: 130 };

    const areas = paintAreasForFinding(box, [weakRegion]);

    expect(areas).toContainEqual({ left: 20, top: 100, right: 500, bottom: 115 });
  });

  it('does not extend rows beyond the box', () => {
    const box = { left: 40, top: 100, right: 120, bottom: 115 };
    const weakRegion = { left: 0, top: 0, right: 600, bottom: 300 };

    const areas = paintAreasForFinding(box, [weakRegion]);

    for (const area of areas) {
      expect(area.top).toBe(100);
      expect(area.bottom).toBe(115);
    }
  });
});
