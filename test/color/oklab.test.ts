import { describe, expect, it } from 'vitest';
import { chromaticDistance, toOklab } from '../../src/color/oklab.js';
import { hexColor } from './hex.js';

describe('toOklab', () => {
  // Reference values are Ottosson's published Oklab numbers.
  it('maps white to lightness 1 with no color', () => {
    const white = toOklab(hexColor('#ffffff'));
    expect(white.lightness).toBeCloseTo(1, 4);
    expect(white.a).toBeCloseTo(0, 4);
    expect(white.b).toBeCloseTo(0, 4);
  });

  it('matches the reference value for pure red', () => {
    const red = toOklab(hexColor('#ff0000'));
    expect(red.lightness).toBeCloseTo(0.62796, 4);
    expect(red.a).toBeCloseTo(0.22486, 4);
    expect(red.b).toBeCloseTo(0.12585, 4);
  });

  it('matches the reference value for pure green', () => {
    const green = toOklab(hexColor('#00ff00'));
    expect(green.lightness).toBeCloseTo(0.86644, 4);
    expect(green.a).toBeCloseTo(-0.23389, 4);
    expect(green.b).toBeCloseTo(0.1795, 4);
  });

  it('matches the reference value for pure blue', () => {
    const blue = toOklab(hexColor('#0000ff'));
    expect(blue.lightness).toBeCloseTo(0.45201, 4);
    expect(blue.a).toBeCloseTo(-0.03246, 4);
    expect(blue.b).toBeCloseTo(-0.31153, 4);
  });
});

describe('chromaticDistance', () => {
  it('is 0 for identical colors', () => {
    expect(chromaticDistance(hexColor('#336699'), hexColor('#336699'))).toBe(0);
  });

  it('is large for opposite hues such as red and green', () => {
    expect(chromaticDistance(hexColor('#ff0000'), hexColor('#00ff00'))).toBeGreaterThan(0.4);
  });

  it('ignores lightness: black and white are both neutral, so the distance is 0', () => {
    // Their brightness differs a lot, but neither has a hue, so only a and b count.
    expect(chromaticDistance(hexColor('#000000'), hexColor('#ffffff'))).toBeCloseTo(0, 6);
  });

  it('is symmetric', () => {
    const red = hexColor('#ff0000');
    const blue = hexColor('#0000ff');
    expect(chromaticDistance(red, blue)).toBeCloseTo(chromaticDistance(blue, red), 12);
  });
});
