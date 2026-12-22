import sharp from 'sharp';
import type { XrayAnimation } from './types.js';

// Dithering adds dots that look like noise on text. A low value keeps the letters clean; colours in the
// frames are few, so the palette holds them without it.
const GIF_DITHER = 0.2;

// How hard the encoder works on the palette, from 1 to 10. On the demo animation 3 takes half the time of the
// default 7, and the file has the same size.
const GIF_EFFORT = 3;

// Encodes the frames as one looping GIF. The frames are the same size, so the encoder can store only
// the parts that change between frames.
export async function encodeXrayGif(animation: XrayAnimation): Promise<Buffer> {
  return sharp(
    animation.frames.map((frame) => frame.png),
    { join: { animated: true } },
  )
    .gif({
      loop: 0,
      delay: animation.frames.map((frame) => frame.delayMilliseconds),
      dither: GIF_DITHER,
      effort: GIF_EFFORT,
    })
    .toBuffer();
}
