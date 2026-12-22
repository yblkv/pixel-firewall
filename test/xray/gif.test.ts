import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { encodeXrayGif } from '../../src/xray/gif.js';
import type { XrayAnimation } from '../../src/xray/types.js';

const FRAME_WIDTH = 1280;
const FRAME_HEIGHT = 560;
const MAXIMUM_GIF_BYTES = 5 * 1024 * 1024;

// A plain colour picture stands in for a rendered frame. The GIF encoder does not care what is drawn.
async function colouredFrame(red: number, green: number, blue: number): Promise<Buffer> {
  return sharp({
    create: {
      width: FRAME_WIDTH,
      height: FRAME_HEIGHT,
      channels: 3,
      background: { r: red, g: green, b: blue },
    },
  })
    .png()
    .toBuffer();
}

async function threeFrameAnimation(): Promise<XrayAnimation> {
  return {
    frames: [
      { png: await colouredFrame(10, 10, 10), delayMilliseconds: 1000 },
      { png: await colouredFrame(200, 30, 30), delayMilliseconds: 60 },
      { png: await colouredFrame(30, 200, 240), delayMilliseconds: 3000 },
    ],
  };
}

describe('encodeXrayGif', () => {
  it('writes every frame, in order, with its size and delay', async () => {
    const gif = await encodeXrayGif(await threeFrameAnimation());
    const metadata = await sharp(gif, { animated: true }).metadata();

    expect(metadata.pages).toBe(3);
    expect(metadata.width).toBe(FRAME_WIDTH);
    expect(metadata.pageHeight).toBe(FRAME_HEIGHT);
    expect(metadata.loop).toBe(0);
    expect(metadata.delay).toEqual([1000, 60, 3000]);
  });

  it('stays far below the 5 MB limit for a short animation', async () => {
    const gif = await encodeXrayGif(await threeFrameAnimation());
    expect(gif.length).toBeLessThan(MAXIMUM_GIF_BYTES);
  });

  it('gives the same bytes for the same frames, so the output can be checked', async () => {
    const animation = await threeFrameAnimation();
    const first = await encodeXrayGif(animation);
    const second = await encodeXrayGif(animation);
    expect(first.equals(second)).toBe(true);
  });
});
