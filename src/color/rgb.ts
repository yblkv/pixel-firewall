// Channels are 0..255 like browser CSS values. Fractional values are allowed because blending
// (compositeOver) can produce them.
export interface RgbColor {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
}

// Below this point sRGB is a straight line; above it the curve is a power function.
const SRGB_LINEAR_SEGMENT_THRESHOLD = 0.04045;

// Converts one gamma-encoded sRGB channel (0..255) to linear light (0..1).
// Brightness math (contrast, luminance) only makes sense in linear light.
export function srgbChannelToLinear(channel: number): number {
  const normalized = channel / 255;
  if (normalized <= SRGB_LINEAR_SEGMENT_THRESHOLD) {
    return normalized / 12.92;
  }
  return ((normalized + 0.055) / 1.055) ** 2.4;
}

// Alpha blending as browsers do it: mix the gamma-encoded values directly, without linearizing.
// The result is what the user actually sees on screen.
export function compositeOver(foreground: RgbColor, alpha: number, background: RgbColor): RgbColor {
  return {
    red: foreground.red * alpha + background.red * (1 - alpha),
    green: foreground.green * alpha + background.green * (1 - alpha),
    blue: foreground.blue * alpha + background.blue * (1 - alpha),
  };
}
