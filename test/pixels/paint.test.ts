import { describe, expect, it } from 'vitest';
import { paintIndistinguishablePixels } from '../../src/pixels/paint.js';
import { createTileBackgrounds } from '../../src/pixels/tile-backgrounds.js';
import { colorAt, createSolidImage, fillRect } from './fixtures.js';

const WHITE = { red: 255, green: 255, blue: 255 };
const BLACK = { red: 0, green: 0, blue: 0 };
const FAINT = { red: 250, green: 250, blue: 250 };

describe('paintIndistinguishablePixels', () => {
  it('paints faint pixels with the background and keeps visible pixels', () => {
    const source = createSolidImage(32, 32, WHITE);
    fillRect(source, 4, 4, 6, 6, FAINT);
    fillRect(source, 8, 4, 9, 6, BLACK);
    const target = Buffer.from(source.pixels);

    const changedCount = paintIndistinguishablePixels(
      source,
      target,
      { left: 0, top: 0, right: 16, bottom: 16 },
      createTileBackgrounds(source),
    );

    const painted = { width: source.width, height: source.height, pixels: target };
    expect(colorAt(painted, 4, 4)).toEqual(WHITE);
    expect(colorAt(painted, 5, 5)).toEqual(WHITE);
    // The black pixels are visible text: painting must not touch them.
    expect(colorAt(painted, 8, 4)).toEqual(BLACK);
    expect(changedCount).toBe(4);
  });

  it('leaves pixels outside the area alone, even when they are faint', () => {
    const source = createSolidImage(32, 32, WHITE);
    fillRect(source, 20, 20, 22, 22, FAINT);
    const target = Buffer.from(source.pixels);

    const changedCount = paintIndistinguishablePixels(
      source,
      target,
      { left: 0, top: 0, right: 16, bottom: 16 },
      createTileBackgrounds(source),
    );

    expect(changedCount).toBe(0);
    expect(colorAt({ width: 32, height: 32, pixels: target }, 20, 20)).toEqual(FAINT);
  });

  it('counts a pixel once when an overlapping area paints it again', () => {
    const source = createSolidImage(32, 32, WHITE);
    fillRect(source, 4, 4, 6, 6, FAINT);
    const target = Buffer.from(source.pixels);
    const area = { left: 0, top: 0, right: 16, bottom: 16 };
    const backgrounds = createTileBackgrounds(source);

    const firstCount = paintIndistinguishablePixels(source, target, area, backgrounds);
    const secondCount = paintIndistinguishablePixels(source, target, area, backgrounds);

    expect(firstCount).toBe(4);
    expect(secondCount).toBe(0);
  });

  it('paints with the local background, so a grey page stays grey', () => {
    const grey = { red: 200, green: 200, blue: 200 };
    const source = createSolidImage(32, 32, grey);
    // A faint pixel (3 levels off the page colour) inside the grey page.
    fillRect(source, 10, 10, 11, 11, { red: 203, green: 203, blue: 203 });
    const target = Buffer.from(source.pixels);

    paintIndistinguishablePixels(
      source,
      target,
      { left: 0, top: 0, right: 32, bottom: 32 },
      createTileBackgrounds(source),
    );

    expect(colorAt({ width: 32, height: 32, pixels: target }, 10, 10)).toEqual(grey);
  });

  it('does nothing for an empty area', () => {
    const source = createSolidImage(8, 8, WHITE);
    const target = Buffer.from(source.pixels);

    const changedCount = paintIndistinguishablePixels(
      source,
      target,
      { left: 4, top: 4, right: 4, bottom: 9 },
      createTileBackgrounds(source),
    );

    expect(changedCount).toBe(0);
  });
});
