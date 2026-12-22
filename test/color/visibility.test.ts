import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../../src/color/contrast.js';
import { isIndistinguishable } from '../../src/color/visibility.js';
import { hexColor } from './hex.js';

describe('isIndistinguishable', () => {
  it.each([
    ['#fafafa on white', '#fafafa', '#ffffff'],
    ['#0a0a0a on black', '#0a0a0a', '#000000'],
    ['pale yellow #ffffe0 on white (low contrast, faint tint)', '#ffffe0', '#ffffff'],
    ['identical colors', '#808080', '#808080'],
  ])('reports %s as indistinguishable', (_description, foregroundHex, backgroundHex) => {
    expect(isIndistinguishable(hexColor(foregroundHex), hexColor(backgroundHex))).toBe(true);
  });

  it.each([
    ['black on white has full contrast', '#000000', '#ffffff'],
    ['#777777 on white passes the contrast check', '#777777', '#ffffff'],
    ['yellow on white: low contrast, but the hue is clearly different', '#ffff00', '#ffffff'],
  ])('reports %s as visible', (_description, foregroundHex, backgroundHex) => {
    expect(isIndistinguishable(hexColor(foregroundHex), hexColor(backgroundHex))).toBe(false);
  });

  it('treats red and green of similar brightness as visible, even though WCAG contrast is about 1:1', () => {
    const red = hexColor('#ff0000');
    // #009900 is picked so that its brightness matches red: the contrast check alone would call the
    // pair indistinguishable, which is the failure this function is meant to catch.
    const green = hexColor('#009900');
    expect(contrastRatio(red, green)).toBeLessThan(1.1);
    expect(isIndistinguishable(red, green)).toBe(false);
  });
});
