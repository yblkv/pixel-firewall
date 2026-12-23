import { describe, expect, it } from 'vitest';
import { ElementTree } from '../../../src/dom/analysis/element-tree.js';
import { isCommonUiPattern } from '../../../src/dom/analysis/ui-pattern.js';
import { buildElement, buildFacts } from '../facts-builder.js';

const NO_IDS = new Set<string>();
// The text sits in the third slide, which is off to the right of a 400x120 clipping box.
const HIDDEN_SUBJECT = { left: 800, top: 0, right: 1200, bottom: 20 };

// Element 0 is the carousel box. Elements 1 and 2 are slides; element 3 is the text inside the third.
function carouselFacts(options: {
  secondSlideClass?: string[];
  clipperSize?: { width: number; height: number };
  siblingVisible?: boolean;
}) {
  const size = options.clipperSize ?? { width: 400, height: 120 };
  const visibleSlideBox =
    options.siblingVisible === false
      ? { x: 800, y: 0, width: 400, height: 100 }
      : { x: 0, y: 0, width: 400, height: 100 };
  return buildFacts([
    buildElement({
      overflowX: 'hidden',
      box: { x: 0, y: 0, width: size.width, height: size.height },
      clientWidth: size.width,
      clientHeight: size.height,
    }),
    buildElement({ parentIndex: 0, classNames: ['slide'], box: visibleSlideBox }),
    buildElement({
      parentIndex: 0,
      classNames: options.secondSlideClass ?? ['slide'],
      box: { x: 800, y: 0, width: 400, height: 100 },
    }),
    buildElement({ parentIndex: 2, box: { x: 800, y: 0, width: 400, height: 20 } }),
  ]);
}

describe('repeated item in a carousel without ARIA', () => {
  it('is a common UI pattern when a visible sibling of the same class sits in the same box', () => {
    const tree = new ElementTree(carouselFacts({}));
    expect(isCommonUiPattern(tree, 3, HIDDEN_SUBJECT, true, NO_IDS)).toBe(true);
  });

  it('is not a pattern when the sibling is not visible inside the box', () => {
    const tree = new ElementTree(carouselFacts({ siblingVisible: false }));
    expect(isCommonUiPattern(tree, 3, HIDDEN_SUBJECT, true, NO_IDS)).toBe(false);
  });

  it('is not a pattern when the sibling has another class', () => {
    const tree = new ElementTree(carouselFacts({ secondSlideClass: ['banner'] }));
    expect(isCommonUiPattern(tree, 3, HIDDEN_SUBJECT, true, NO_IDS)).toBe(false);
  });

  it('is not a pattern when the box is smaller than a carousel', () => {
    const tree = new ElementTree(carouselFacts({ clipperSize: { width: 90, height: 120 } }));
    expect(isCommonUiPattern(tree, 3, HIDDEN_SUBJECT, true, NO_IDS)).toBe(false);
  });

  it('is never a pattern for visible text', () => {
    const tree = new ElementTree(carouselFacts({}));
    expect(isCommonUiPattern(tree, 3, HIDDEN_SUBJECT, false, NO_IDS)).toBe(false);
  });
});

describe('a line cut with an ellipsis', () => {
  // One element: a box that clips its text sideways, and the text is the box itself. The box is 400 px wide and 17 px
  // high, and the text sits on the same rows.
  const SENTENCE_BOX = { left: 0, top: 0, right: 476, bottom: 17 };
  function cutLineFacts(overrides: Parameters<typeof buildElement>[0]) {
    return buildFacts([
      buildElement({
        overflowX: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        box: { x: 0, y: 0, width: 400, height: 17 },
        clientWidth: 400,
        clientHeight: 17,
        ...overrides,
      }),
    ]);
  }

  it('is a common UI pattern when the box marks the cut with an ellipsis on one line', () => {
    const tree = new ElementTree(cutLineFacts({}));
    expect(isCommonUiPattern(tree, 0, SENTENCE_BOX, true, NO_IDS)).toBe(true);
  });

  it('is not a pattern when the box cuts without an ellipsis', () => {
    const tree = new ElementTree(cutLineFacts({ textOverflow: 'clip' }));
    expect(isCommonUiPattern(tree, 0, SENTENCE_BOX, true, NO_IDS)).toBe(false);
  });

  it('is not a pattern when the text may wrap onto new lines', () => {
    const tree = new ElementTree(cutLineFacts({ whiteSpace: 'normal' }));
    expect(isCommonUiPattern(tree, 0, SENTENCE_BOX, true, NO_IDS)).toBe(false);
  });

  it('is not a pattern when the box has no width', () => {
    const tree = new ElementTree(cutLineFacts({ clientWidth: 0 }));
    expect(isCommonUiPattern(tree, 0, SENTENCE_BOX, true, NO_IDS)).toBe(false);
  });

  it('is not a pattern when the text lies outside the box vertically', () => {
    const tree = new ElementTree(cutLineFacts({}));
    const lowerSentence = { left: 0, top: 40, right: 476, bottom: 60 };
    expect(isCommonUiPattern(tree, 0, lowerSentence, true, NO_IDS)).toBe(false);
  });
});
