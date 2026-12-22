import type { RgbColor } from '../../src/color/rgb.js';

// Test helper: lets expected colors be written as the hex codes that designers and CSS use.
// Throws on a malformed code so a typo in a test fails loudly instead of silently giving black.
export function hexColor(hex: string): RgbColor {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) {
    throw new Error(`Expected a #rrggbb color, got "${hex}"`);
  }
  return {
    red: Number.parseInt(hex.slice(1, 3), 16),
    green: Number.parseInt(hex.slice(3, 5), 16),
    blue: Number.parseInt(hex.slice(5, 7), 16),
  };
}
