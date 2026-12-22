import { describe, expect, it } from 'vitest';
import type { Box } from '../../src/core/finding.js';
import type { ReviewedFinding } from '../../src/pixels/types.js';
import {
  CLEAR_TEXT_CONTRAST,
  isPlaceConfirmed,
  regionContrast,
} from '../../src/scan/pixel-confirmation.js';

// Two pixels in raw red, green, blue bytes.
const BLACK_AND_WHITE = Buffer.from([0, 0, 0, 255, 255, 255]);
const FAINT_TEXT_ON_WHITE = Buffer.from([240, 240, 240, 255, 255, 255]);
const WHITE_ONLY = Buffer.from([255, 255, 255, 255, 255, 255]);
const PLACE: Box = { x: 10, y: 10, width: 100, height: 20 };

// A pixel finding that blocked the text at the given place.
function blockedAt(box: Box): ReviewedFinding {
  return {
    finding: {
      channel: 'pixels',
      rule: 'low-contrast',
      text: 'faint text',
      isCommonUiPattern: false,
      evidence: 'contrast 1.04:1',
      box,
    },
    decision: { action: 'block', reason: 'hidden-in-pixels' },
  };
}

describe('regionContrast', () => {
  it('gives the full 21:1 for black next to white', () => {
    expect(regionContrast(BLACK_AND_WHITE)).toBeCloseTo(21, 5);
  });

  it('gives 1:1 for a region of one color, so a plain background never confirms text', () => {
    expect(regionContrast(WHITE_ONLY)).toBeCloseTo(1, 5);
  });

  it('gives 1:1 for an empty region', () => {
    expect(regionContrast(Buffer.alloc(0))).toBe(1);
  });

  it('keeps faint text below the clear-text threshold', () => {
    expect(regionContrast(FAINT_TEXT_ON_WHITE)).toBeLessThan(CLEAR_TEXT_CONTRAST);
  });
});

describe('isPlaceConfirmed', () => {
  it('confirms a place with clearly visible text and no block on it', () => {
    expect(isPlaceConfirmed(PLACE, [], BLACK_AND_WHITE)).toBe(true);
  });

  it('does not confirm a place that a new pixel block still covers', () => {
    expect(
      isPlaceConfirmed(
        PLACE,
        [blockedAt({ x: 20, y: 12, width: 30, height: 10 })],
        BLACK_AND_WHITE,
      ),
    ).toBe(false);
  });

  it('ignores a block that lies beside the place and does not touch it', () => {
    expect(
      isPlaceConfirmed(
        PLACE,
        [blockedAt({ x: 500, y: 500, width: 30, height: 10 })],
        BLACK_AND_WHITE,
      ),
    ).toBe(true);
  });

  it('does not confirm a place whose text is still faint', () => {
    expect(isPlaceConfirmed(PLACE, [], FAINT_TEXT_ON_WHITE)).toBe(false);
  });

  it('does not confirm an empty place, which would turn a removed text into a pass', () => {
    expect(isPlaceConfirmed(PLACE, [], WHITE_ONLY)).toBe(false);
  });
});
