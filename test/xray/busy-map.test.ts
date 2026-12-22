import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { buildBusyMap, countBusyPixels, readBusyMap } from '../../src/xray/busy-map.js';

describe('countBusyPixels', () => {
  // A 4 by 3 map with two busy pixels: (1, 1) and (2, 2).
  const busyMap = buildBusyMap(4, 3, (x, y) => (x === 1 && y === 1) || (x === 2 && y === 2));

  it('counts all busy pixels of the whole map', () => {
    expect(countBusyPixels(busyMap, 0, 0, 4, 3)).toBe(2);
  });

  it('counts only the busy pixels inside a rectangle', () => {
    expect(countBusyPixels(busyMap, 1, 1, 2, 2)).toBe(2);
    expect(countBusyPixels(busyMap, 0, 0, 1, 1)).toBe(0);
    expect(countBusyPixels(busyMap, 3, 0, 1, 3)).toBe(0);
  });

  it('rounds a fractional rectangle outwards, so every partly covered pixel counts', () => {
    // The rectangle covers x from 0.5 to 1.5, so it touches the pixel columns 0 and 1; only (1, 1) is busy.
    expect(countBusyPixels(busyMap, 0.5, 1, 1, 1)).toBe(1);
    expect(countBusyPixels(busyMap, 0.5, 0, 0.5, 1)).toBe(0);
  });

  it('counts a rectangle that reaches past the map only inside the map', () => {
    expect(countBusyPixels(busyMap, 2, 2, 10, 10)).toBe(1);
    expect(countBusyPixels(busyMap, -5, -5, 7, 7)).toBe(1);
  });
});

describe('readBusyMap', () => {
  // A 20 by 10 white picture with a black square inside it, at the same size as the map.
  async function pictureWithBlackSquare(): Promise<Buffer> {
    const black = await sharp({
      create: { width: 6, height: 4, channels: 3, background: '#000000' },
    })
      .png()
      .toBuffer();
    return sharp({
      create: { width: 20, height: 10, channels: 3, background: '#ffffff' },
    })
      .composite([{ input: black, left: 7, top: 3 }])
      .png()
      .toBuffer();
  }

  it('marks the edges of a drawn shape as busy and leaves the flat background free', async () => {
    const busyMap = await readBusyMap(await pictureWithBlackSquare(), 20, 10);

    expect(countBusyPixels(busyMap, 0, 0, 5, 2)).toBe(0);
    expect(countBusyPixels(busyMap, 0, 0, 20, 10)).toBeGreaterThan(0);
  });

  it('leaves the part of the map below the picture free', async () => {
    const busyMap = await readBusyMap(await pictureWithBlackSquare(), 20, 14);

    expect(busyMap.height).toBe(14);
    expect(countBusyPixels(busyMap, 0, 10, 20, 4)).toBe(0);
  });
});
