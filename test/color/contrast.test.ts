import { describe, expect, it } from 'vitest';
import { contrastRatio, relativeLuminance } from '../../src/color/contrast.js';
import { hexColor } from './hex.js';

describe('relativeLuminance', () => {
  it('is 1 for white and 0 for black', () => {
    expect(relativeLuminance(hexColor('#ffffff'))).toBeCloseTo(1, 6);
    expect(relativeLuminance(hexColor('#000000'))).toBe(0);
  });

  it('weights green most and blue least, as the eye does', () => {
    expect(relativeLuminance(hexColor('#ff0000'))).toBeCloseTo(0.2126, 4);
    expect(relativeLuminance(hexColor('#00ff00'))).toBeCloseTo(0.7152, 4);
    expect(relativeLuminance(hexColor('#0000ff'))).toBeCloseTo(0.0722, 4);
  });
});

describe('contrastRatio', () => {
  // Reference values are WCAG 2.x examples, checked to two decimal places.
  it.each([
    ['black on white is the maximum', '#000000', '#ffffff', 21],
    ['#777777 on white', '#777777', '#ffffff', 4.48],
    ['#767676 on white is the lowest gray that passes AA text', '#767676', '#ffffff', 4.54],
    ['pure red on white', '#ff0000', '#ffffff', 4.0],
    ['#fafafa on white is almost invisible', '#fafafa', '#ffffff', 1.04],
  ])('%s', (_description, firstHex, secondHex, expectedRatio) => {
    expect(contrastRatio(hexColor(firstHex), hexColor(secondHex))).toBeCloseTo(expectedRatio, 2);
  });

  it('gives the same result regardless of argument order', () => {
    const gray = hexColor('#777777');
    const white = hexColor('#ffffff');
    expect(contrastRatio(gray, white)).toBe(contrastRatio(white, gray));
  });

  it('is 1 for identical colors', () => {
    expect(contrastRatio(hexColor('#123456'), hexColor('#123456'))).toBe(1);
  });
});
