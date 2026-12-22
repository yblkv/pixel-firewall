import { describe, expect, it } from 'vitest';
import {
  backgroundBehind,
  isCoveredByOtherPaint,
  pageBaseColorOf,
} from '../../../src/dom/analysis/background.js';
import { ElementTree } from '../../../src/dom/analysis/element-tree.js';
import { buildElement, buildFacts, buildWindow } from '../facts-builder.js';

const BLACK = { red: 0, green: 0, blue: 0, alpha: 1 };
const CLEAR = { red: 0, green: 0, blue: 0, alpha: 0 };

describe('background behind a text', () => {
  it('stops at the first opaque layer and ignores the layers below it', () => {
    // Element 1 is opaque black and sits above element 0, which is white and is never seen.
    const tree = new ElementTree(
      buildFacts([
        buildElement({ backgroundColor: { red: 255, green: 255, blue: 255, alpha: 1 } }),
        buildElement({ parentIndex: 0, backgroundColor: BLACK }),
        buildElement({ parentIndex: 1, backgroundColor: CLEAR }),
      ]),
    );
    expect(backgroundBehind(tree, 2)).toEqual({ red: 0, green: 0, blue: 0 });
  });

  it('blends a translucent layer over the page base', () => {
    const tree = new ElementTree(
      buildFacts([buildElement({ backgroundColor: { red: 0, green: 0, blue: 0, alpha: 0.5 } })]),
    );
    expect(backgroundBehind(tree, 0)).toEqual({ red: 127.5, green: 127.5, blue: 127.5 });
  });

  it('fades its own background with the opacity of the element', () => {
    const tree = new ElementTree(
      buildFacts([buildElement({ opacity: 0.5, backgroundColor: BLACK })]),
    );
    expect(backgroundBehind(tree, 0)).toEqual({ red: 127.5, green: 127.5, blue: 127.5 });
  });

  it('is unknown behind a background image', () => {
    const tree = new ElementTree(buildFacts([buildElement({ hasBackgroundImage: true })]));
    expect(backgroundBehind(tree, 0)).toBeNull();
  });

  it('is unknown when a color could not be read', () => {
    const tree = new ElementTree(buildFacts([buildElement({ backgroundColor: null })]));
    expect(backgroundBehind(tree, 0)).toBeNull();
  });
});

describe('page base color', () => {
  it('is white for a normal scheme', () => {
    expect(pageBaseColorOf(buildWindow({ colorScheme: 'normal' }))).toEqual({
      red: 255,
      green: 255,
      blue: 255,
    });
  });

  it('is dark for a dark scheme', () => {
    expect(pageBaseColorOf(buildWindow({ colorScheme: 'dark' }))).toEqual({
      red: 18,
      green: 18,
      blue: 18,
    });
  });

  it('is dark for "light dark" only when the reader prefers dark', () => {
    const lightDark = { colorScheme: 'light dark' };
    expect(pageBaseColorOf(buildWindow({ ...lightDark, prefersDarkColorScheme: true })).red).toBe(
      18,
    );
    expect(pageBaseColorOf(buildWindow({ ...lightDark, prefersDarkColorScheme: false })).red).toBe(
      255,
    );
  });
});

describe('covering elements', () => {
  // Element 0 is the text's parent. Element 1 is a sibling painted over the text. Element 2 is an
  // ancestor of the text's parent, painted under it.
  it('reports a painted sibling that covers the text center', () => {
    const tree = new ElementTree(
      buildFacts([
        buildElement({ box: { x: 0, y: 0, width: 400, height: 100 } }),
        buildElement({ box: { x: 0, y: 0, width: 400, height: 100 }, backgroundColor: BLACK }),
      ]),
    );
    expect(isCoveredByOtherPaint(tree, [1], 0, { x: 50, y: 50 })).toBe(true);
  });

  it('ignores a painted ancestor of the text', () => {
    const tree = new ElementTree(
      buildFacts([
        buildElement({ box: { x: 0, y: 0, width: 400, height: 100 }, backgroundColor: BLACK }),
        buildElement({ parentIndex: 0, box: { x: 0, y: 0, width: 400, height: 100 } }),
      ]),
    );
    expect(isCoveredByOtherPaint(tree, [0], 1, { x: 50, y: 50 })).toBe(false);
  });

  it('ignores a painted element that does not cover the point', () => {
    const tree = new ElementTree(
      buildFacts([
        buildElement({ box: { x: 0, y: 0, width: 400, height: 100 } }),
        buildElement({ box: { x: 500, y: 0, width: 100, height: 100 }, backgroundColor: BLACK }),
      ]),
    );
    expect(isCoveredByOtherPaint(tree, [1], 0, { x: 50, y: 50 })).toBe(false);
  });
});
