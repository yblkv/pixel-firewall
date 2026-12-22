import { describe, expect, it } from 'vitest';
import { ElementTree } from '../../../src/dom/analysis/element-tree.js';
import { isOutsideReachableArea } from '../../../src/dom/analysis/reachability.js';
import { buildElement, buildFacts, buildWindow } from '../facts-builder.js';

function rectangle(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height };
}

describe('reachable area', () => {
  it('counts fixed content outside the viewport as unreachable', () => {
    const tree = new ElementTree(
      buildFacts([
        buildElement({ position: 'fixed', box: { x: 0, y: 700, width: 100, height: 20 } }),
      ]),
    );
    expect(isOutsideReachableArea(tree, 0, rectangle(0, 700, 100, 20))).toBe(true);
  });

  it('counts text below the screen as reachable when the page can scroll to it', () => {
    const tree = new ElementTree(
      buildFacts([buildElement({ box: { x: 0, y: 700, width: 100, height: 20 } })], {
        window: buildWindow({ rootScrollHeight: 1200 }),
      }),
    );
    expect(isOutsideReachableArea(tree, 0, rectangle(0, 700, 100, 20))).toBe(false);
  });

  it('counts text beyond the page scroll area as unreachable', () => {
    const tree = new ElementTree(
      buildFacts([buildElement({ box: { x: 0, y: 700, width: 100, height: 20 } })]),
    );
    expect(isOutsideReachableArea(tree, 0, rectangle(0, 700, 100, 20))).toBe(true);
  });

  it('treats a left-to-right scroll container as unreachable on its negative side', () => {
    const tree = new ElementTree(
      buildFacts([
        buildElement({
          overflowX: 'auto',
          clientWidth: 100,
          scrollWidth: 300,
          box: { x: 0, y: 0, width: 100, height: 100 },
        }),
        buildElement({ parentIndex: 0, box: { x: -150, y: 0, width: 20, height: 20 } }),
      ]),
    );
    expect(isOutsideReachableArea(tree, 1, rectangle(-150, 0, 20, 20))).toBe(true);
  });

  it('reaches the negative side of a right-to-left scroll container', () => {
    const scroller = buildElement({
      overflowX: 'auto',
      direction: 'rtl',
      clientWidth: 100,
      scrollWidth: 300,
      box: { x: 0, y: 0, width: 100, height: 100 },
    });
    const textAt = (left: number) =>
      new ElementTree(
        buildFacts([
          scroller,
          buildElement({ parentIndex: 0, box: { x: left, y: 0, width: 20, height: 20 } }),
        ]),
      );
    // Right-to-left content starts at the right edge, so the range -200..100 is reachable.
    expect(isOutsideReachableArea(textAt(-150), 1, rectangle(-150, 0, 20, 20))).toBe(false);
    expect(isOutsideReachableArea(textAt(-250), 1, rectangle(-250, 0, 20, 20))).toBe(true);
  });
});
