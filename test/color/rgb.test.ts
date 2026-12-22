import { describe, expect, it } from 'vitest';
import { compositeOver, srgbChannelToLinear } from '../../src/color/rgb.js';
import { hexColor } from './hex.js';

describe('srgbChannelToLinear', () => {
  it('maps the ends of the range to 0 and 1', () => {
    expect(srgbChannelToLinear(0)).toBe(0);
    expect(srgbChannelToLinear(255)).toBe(1);
  });

  it('uses the power curve for mid-range values (sRGB 128 is about 0.2159 linear)', () => {
    // A linear-light formula would give 128/255 here (about 0.50), so this checks the curve itself.
    expect(srgbChannelToLinear(128)).toBeCloseTo(0.21586, 4);
  });
});

describe('compositeOver', () => {
  const white = hexColor('#ffffff');
  const black = hexColor('#000000');

  it('returns the background when alpha is 0', () => {
    expect(compositeOver(black, 0, white)).toEqual(white);
  });

  it('returns the foreground when alpha is 1', () => {
    expect(compositeOver(black, 1, white)).toEqual(black);
  });

  it('mixes gamma-encoded values directly, the way browsers do (black at 50% over white is 127.5)', () => {
    expect(compositeOver(black, 0.5, white)).toEqual({ red: 127.5, green: 127.5, blue: 127.5 });
  });

  it('blends each channel separately', () => {
    // Pure red at 50% over white leaves green and blue at the halfway point.
    expect(compositeOver(hexColor('#ff0000'), 0.5, white)).toEqual({
      red: 255,
      green: 127.5,
      blue: 127.5,
    });
  });
});
