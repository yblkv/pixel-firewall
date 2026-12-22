import type { RgbColor } from './rgb.js';
import { srgbChannelToLinear } from './rgb.js';

interface OklabColor {
  readonly lightness: number;
  readonly a: number;
  readonly b: number;
}

// Björn Ottosson's Oklab (2020). The numbers are his published matrices. Oklab is built to match
// how people perceive color differences better than RGB or WCAG luminance does.
// Steps: linear sRGB -> cone responses (LMS) -> cube root -> Lab axes.
export function toOklab(color: RgbColor): OklabColor {
  const red = srgbChannelToLinear(color.red);
  const green = srgbChannelToLinear(color.green);
  const blue = srgbChannelToLinear(color.blue);

  // The cube root makes the scale closer to how brightness is perceived.
  const longCone = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const mediumCone = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const shortCone = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);

  return {
    lightness: 0.2104542553 * longCone + 0.793617785 * mediumCone - 0.0040720468 * shortCone,
    a: 1.9779984951 * longCone - 2.428592205 * mediumCone + 0.4505937099 * shortCone,
    b: 0.0259040371 * longCone + 0.7827717662 * mediumCone - 0.808675766 * shortCone,
  };
}

// Distance between two colors using only the a (green-red) and b (blue-yellow) axes.
// Lightness is left out on purpose: it is handled by contrast, and mixing it in would make
// two colors of different brightness look different even when they have the same hue.
export function chromaticDistance(first: RgbColor, second: RgbColor): number {
  const firstOklab = toOklab(first);
  const secondOklab = toOklab(second);
  const differenceA = firstOklab.a - secondOklab.a;
  const differenceB = firstOklab.b - secondOklab.b;
  return Math.sqrt(differenceA * differenceA + differenceB * differenceB);
}
