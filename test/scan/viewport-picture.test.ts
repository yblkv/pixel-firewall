import { describe, expect, it } from 'vitest';
import { captureViewport } from '../../src/scan/full-page.js';
import type { IsolatedWorld } from '../../src/scan/isolated-world.js';
import type { ScrollReading } from '../../src/scan/scroll-reading.js';
import { TimeLimit } from '../../src/scan/time-limit.js';

function readingAt(scrollY: number): ScrollReading {
  return { scrollY, viewportHeight: 800, scrollHeight: 3000, scrollWidth: 1280 };
}

// A fake page for captureViewport. Each position read returns the next reading of the list, and each capture
// returns a picture that is named after its number, so the test can tell which picture was used.
function fakeWorldWithReadings(readings: readonly ScrollReading[]): {
  world: IsolatedWorld;
  captureCount: () => number;
} {
  let nextReadingIndex = 0;
  let captures = 0;
  const world: IsolatedWorld = {
    contextId: 1,
    session: {
      send: async (method: string) => {
        if (method === 'Runtime.evaluate') {
          const reading = readings[nextReadingIndex];
          nextReadingIndex++;
          if (reading === undefined) {
            throw new Error('The test ran out of readings');
          }
          return { result: { value: reading } };
        }
        if (method === 'Page.captureScreenshot') {
          captures++;
          return { data: Buffer.from(`picture-${captures}`).toString('base64') };
        }
        throw new Error(`Unexpected command ${method}`);
      },
    },
  };
  return { world, captureCount: () => captures };
}

describe('captureViewport', () => {
  // The page moves between the first reading and the second one, so the first picture is not known to show
  // the position it was read at. The picture is taken again, and the second attempt is stable.
  it('takes the picture again when the page moved during it, and accepts the second attempt', async () => {
    const { world, captureCount } = fakeWorldWithReadings([
      readingAt(560),
      readingAt(0),
      readingAt(0),
      readingAt(0),
    ]);

    const picture = await captureViewport(world, new TimeLimit(10_000));

    expect(captureCount()).toBe(2);
    expect(picture.isStable).toBe(true);
    expect(picture.reading.scrollY).toBe(0);
    expect(picture.png.toString()).toBe('picture-2');
  });

  // A page that moves on every attempt gives no picture that shows a known position. After three attempts
  // the picture is returned as unstable, and no exception is raised.
  it('gives up after three attempts and marks the picture as unstable', async () => {
    const { world, captureCount } = fakeWorldWithReadings([
      readingAt(560),
      readingAt(0),
      readingAt(0),
      readingAt(560),
      readingAt(560),
      readingAt(0),
    ]);

    const picture = await captureViewport(world, new TimeLimit(10_000));

    expect(captureCount()).toBe(3);
    expect(picture.isStable).toBe(false);
    expect(picture.reading.scrollY).toBe(0);
  });

  it('takes one picture when the page does not move', async () => {
    const { world, captureCount } = fakeWorldWithReadings([readingAt(800), readingAt(800)]);

    const picture = await captureViewport(world, new TimeLimit(10_000));

    expect(captureCount()).toBe(1);
    expect(picture.isStable).toBe(true);
    expect(picture.reading.scrollY).toBe(800);
  });
});
