import { describe, expect, it } from 'vitest';
import { ElementTree } from '../../../src/dom/analysis/element-tree.js';
import { effectiveFontSizePx } from '../../../src/dom/analysis/font-size.js';
import { filterOpacityOf } from '../../../src/dom/analysis/opacity.js';
import { buildElement, buildFacts } from '../facts-builder.js';

describe('opacity filter', () => {
  it('reads a number and a percentage', () => {
    expect(filterOpacityOf('opacity(0.01)')).toBe(0.01);
    expect(filterOpacityOf('blur(2px) opacity(50%)')).toBe(0.5);
  });

  it('is 1 without an opacity filter', () => {
    expect(filterOpacityOf('none')).toBe(1);
  });
});

describe('effective font size', () => {
  it('multiplies the zoom of an ancestor, which the computed font size does not include', () => {
    const tree = new ElementTree(
      buildFacts([buildElement({ zoom: 0.25 }), buildElement({ parentIndex: 0, fontSizePx: 40 })]),
    );
    expect(effectiveFontSizePx(tree, 1)).toBe(10);
  });

  it('multiplies the scale of a transform matrix', () => {
    const tree = new ElementTree(
      buildFacts([buildElement({ transform: 'matrix(0.01, 0, 0, 0.01, 0, 0)', fontSizePx: 40 })]),
    );
    expect(effectiveFontSizePx(tree, 0)).toBeCloseTo(0.4);
  });
});
