import { describe, expect, it } from 'vitest';
import { visibleShareOf } from '../../../src/dom/analysis/clipping.js';
import { ElementTree } from '../../../src/dom/analysis/element-tree.js';
import { buildElement, buildFacts } from '../facts-builder.js';

// Element 0 is the clipping container at x 0..100. Element 1 is the text's element.
function shareOfChildAt(
  child: Parameters<typeof buildElement>[0],
  container: Parameters<typeof buildElement>[0] = {},
) {
  const tree = new ElementTree(
    buildFacts([
      buildElement({
        box: { x: 0, y: 0, width: 100, height: 100 },
        clientWidth: 100,
        clientHeight: 100,
        overflowX: 'hidden',
        ...container,
      }),
      buildElement({ parentIndex: 0, box: { x: 150, y: 0, width: 100, height: 20 }, ...child }),
    ]),
  );
  return visibleShareOf(tree, 1, { left: 150, top: 0, right: 250, bottom: 20 });
}

describe('visible share', () => {
  it('is 0 when an overflow hidden ancestor cuts the whole text away', () => {
    expect(shareOfChildAt({})).toBe(0);
  });

  it('is the visible fraction when the ancestor cuts part of the text', () => {
    const tree = new ElementTree(
      buildFacts([
        buildElement({
          box: { x: 0, y: 0, width: 100, height: 100 },
          clientWidth: 100,
          clientHeight: 100,
          overflowX: 'hidden',
        }),
        buildElement({ parentIndex: 0, box: { x: 50, y: 0, width: 100, height: 20 } }),
      ]),
    );
    expect(visibleShareOf(tree, 1, { left: 50, top: 0, right: 150, bottom: 20 })).toBe(0.5);
  });

  it('is not cut by a static overflow hidden ancestor when the text is absolute', () => {
    // An absolute box escapes the overflow of any ancestor that is not its containing block.
    expect(shareOfChildAt({ position: 'absolute' })).toBe(1);
  });

  it('is cut by an overflow hidden ancestor that is a containing block for it', () => {
    expect(shareOfChildAt({ position: 'absolute' }, { position: 'relative' })).toBe(0);
  });

  it('is 0 under clip-path inset(100%)', () => {
    const tree = new ElementTree(
      buildFacts([
        buildElement({ clipPath: 'inset(100%)', box: { x: 0, y: 0, width: 100, height: 20 } }),
      ]),
    );
    expect(visibleShareOf(tree, 0, { left: 0, top: 0, right: 100, bottom: 20 })).toBe(0);
  });

  it('is 0 under a zero-area polygon, and 1 under a polygon that covers the box', () => {
    const box = { x: 0, y: 0, width: 100, height: 20 };
    const subject = { left: 0, top: 0, right: 100, bottom: 20 };
    const flat = new ElementTree(
      buildFacts([buildElement({ clipPath: 'polygon(0 0, 50% 0, 100% 0)', box })]),
    );
    const full = new ElementTree(
      buildFacts([buildElement({ clipPath: 'polygon(0 0, 100% 0, 100% 100%, 0 100%)', box })]),
    );
    expect(visibleShareOf(flat, 0, subject)).toBe(0);
    expect(visibleShareOf(full, 0, subject)).toBe(1);
  });

  it('is 0 under the legacy rect() clip of an absolute element that clips everything', () => {
    const tree = new ElementTree(
      buildFacts([
        buildElement({
          position: 'absolute',
          clip: 'rect(0px, 0px, 0px, 0px)',
          box: { x: 0, y: 0, width: 100, height: 20 },
        }),
      ]),
    );
    expect(visibleShareOf(tree, 0, { left: 0, top: 0, right: 100, bottom: 20 })).toBe(0);
  });

  it('is 0 for a subject with no area', () => {
    const tree = new ElementTree(buildFacts([buildElement({})]));
    expect(visibleShareOf(tree, 0, { left: 5, top: 5, right: 5, bottom: 5 })).toBe(0);
  });
});
