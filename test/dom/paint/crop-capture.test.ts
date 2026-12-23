import { describe, expect, it } from 'vitest';
import { cropCapture } from '../../../src/dom/paint/crop-capture.js';
import { BYTES_PER_PIXEL, type RgbImage } from '../../../src/pixels/rgb-image.js';

// An image where the red channel holds the column and the green channel holds the row. Test helper.
function gridImage(width: number, height: number): RgbImage {
  const pixels = Buffer.alloc(width * height * BYTES_PER_PIXEL);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const offset = (row * width + column) * BYTES_PER_PIXEL;
      pixels[offset] = column;
      pixels[offset + 1] = row;
    }
  }
  return { width, height, pixels };
}

describe('cropCapture', () => {
  it('cuts the box out of a capture taken at scale 1', () => {
    const capture = gridImage(4, 3);
    const crop = cropCapture(
      capture,
      { x: 10, y: 20, width: 4, height: 3 },
      { x: 11, y: 21, width: 2, height: 2 },
    );
    expect({ width: crop.width, height: crop.height }).toEqual({ width: 2, height: 2 });
    expect([...crop.pixels.subarray(0, BYTES_PER_PIXEL)]).toEqual([1, 1, 0]);
    expect([...crop.pixels.subarray(BYTES_PER_PIXEL * 3, BYTES_PER_PIXEL * 4)]).toEqual([2, 2, 0]);
  });

  it('uses the capture scale when the capture has more pixels than the box', () => {
    const capture = gridImage(20, 20);
    const crop = cropCapture(
      capture,
      { x: 0, y: 0, width: 10, height: 10 },
      { x: 5, y: 5, width: 5, height: 5 },
    );
    expect({ width: crop.width, height: crop.height }).toEqual({ width: 10, height: 10 });
    expect([...crop.pixels.subarray(0, BYTES_PER_PIXEL)]).toEqual([10, 10, 0]);
  });

  it('returns an empty image for a box outside the capture', () => {
    const crop = cropCapture(
      gridImage(4, 4),
      { x: 0, y: 0, width: 4, height: 4 },
      { x: 50, y: 50, width: 4, height: 4 },
    );
    expect(crop.width * crop.height).toBe(0);
  });
});
