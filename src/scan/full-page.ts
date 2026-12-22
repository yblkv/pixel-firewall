import type { BrowserContext, Page } from 'playwright-core';
import sharp from 'sharp';
import { readField } from './cdp-reply.js';
import { VIEWPORT_HEIGHT, VIEWPORT_WIDTH } from './constants.js';
import { type IsolatedWorld, withIsolatedWorld } from './isolated-world.js';
import {
  isSameReading,
  readScrolling,
  type ScrollReading,
  scrollToAndRead,
} from './scroll-reading.js';
import { MAXIMUM_CHECKED_HEIGHT, planStrips } from './strips.js';
import type { TimeLimit } from './time-limit.js';

export interface FullPageCapture {
  // The page as one PNG, in document coordinates, 1280 px wide.
  readonly png: Buffer;
  // True when the page is taller than the checked height. The rows below were not captured.
  readonly isHeightLimited: boolean;
  // True when the page is wider than the window. The columns to the right were not captured.
  readonly isWiderThanViewport: boolean;
  // Height of the picture in rows. The picture covers rows 0 to height, the rest of the page is not in it.
  readonly height: number;
}

// The viewport as the browser shows it now, with the scroll position it was taken at.
export interface ViewportPicture {
  readonly reading: ScrollReading;
  readonly png: Buffer;
  // False when the page kept moving during every attempt. Such a picture does not show a known part of the
  // page, so its rows must not be used and nothing may be confirmed with it.
  readonly isStable: boolean;
}

// Bytes per pixel of the raw picture: red, green and blue. The alpha channel is dropped, because the page
// is never transparent in the screenshot.
const CHANNELS = 3;
const WHITE = 255;
// Sticky headers and footers cover the top and the bottom of a window. Only the rows in between are taken
// from a window in the middle of the page; the first window starts at row 0 and the last one runs to the end.
const EDGE_ROWS = 120;
const BAND_ROWS = VIEWPORT_HEIGHT - 2 * EDGE_ROWS;

// A piece of the page as raw pixels, placed at its document row.
interface RawPiece {
  readonly top: number;
  readonly height: number;
  readonly pixels: Buffer;
}

// Decodes a part of a PNG into raw pixels. The part is given in the picture's own rows.
async function rawRowsOf(png: Buffer, top: number, height: number): Promise<Buffer> {
  return sharp(png)
    .extract({ left: 0, top, width: VIEWPORT_WIDTH, height })
    .removeAlpha()
    .raw()
    .toBuffer();
}

// Takes one window picture of the viewport. The page's own scroll is not used, so this works also when
// the page replaces window.scrollTo.
async function captureWindow(
  world: IsolatedWorld,
  limit: TimeLimit,
  scrollTop: number,
): Promise<ViewportPicture> {
  // The scroll is applied at once (behavior instant), and the capture waits for the next frame by itself,
  // so no pause is needed.
  await limit.race(scrollToAndRead(world, scrollTop));
  return captureViewport(world, limit);
}

// How many times the picture is taken when the page moves while it is taken.
const MAXIMUM_PICTURE_ATTEMPTS = 3;

interface PictureAttempt {
  readonly readingBefore: ScrollReading;
  readonly png: Buffer;
  readonly readingAfter: ScrollReading;
}

// One picture with the position read before and after it. A scroll handler of the page runs in the frame
// after a scroll, so it can move the page between the first reading and the picture. The picture then shows
// another part of the page than the first reading says.
async function takePictureAttempt(world: IsolatedWorld, limit: TimeLimit): Promise<PictureAttempt> {
  const readingBefore = await limit.race(readScrolling(world));
  const reply: unknown = await limit.race(
    world.session.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }),
  );
  const data = readField(reply, 'data');
  if (typeof data !== 'string') {
    throw new Error('The browser did not return the window picture');
  }
  // The reading after the picture is what makes the check: a page that moved during the picture shows a
  // different reading here.
  const readingAfter = await limit.race(readScrolling(world));
  return { readingBefore, png: Buffer.from(data, 'base64'), readingAfter };
}

// Takes the picture of the viewport as it is now. The reading that goes with the picture is the one read
// after it, and the picture is taken again when the page moved during it. When the page keeps moving, the
// picture is returned with isStable false instead of a guess.
export async function captureViewport(
  world: IsolatedWorld,
  limit: TimeLimit,
): Promise<ViewportPicture> {
  let attempt = await takePictureAttempt(world, limit);
  for (
    let attemptNumber = 1;
    !isSameReading(attempt.readingBefore, attempt.readingAfter) &&
    attemptNumber < MAXIMUM_PICTURE_ATTEMPTS;
    attemptNumber++
  ) {
    attempt = await takePictureAttempt(world, limit);
  }
  return {
    reading: attempt.readingAfter,
    png: attempt.png,
    isStable: isSameReading(attempt.readingBefore, attempt.readingAfter),
  };
}

// Takes a part of the page that the scroll could not reach, with clipped captures. Slow (about 10 s a strip
// on a long page), so it runs only for the rows that the scroll did not cover.
async function captureRemainingRows(
  world: IsolatedWorld,
  limit: TimeLimit,
  fromRow: number,
  toRow: number,
): Promise<RawPiece[]> {
  const pieces: RawPiece[] = [];
  for (const strip of planStrips(fromRow, toRow)) {
    const reply: unknown = await limit.race(
      world.session.send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y: strip.top, width: VIEWPORT_WIDTH, height: strip.height, scale: 1 },
      }),
    );
    const data = readField(reply, 'data');
    if (typeof data !== 'string') {
      throw new Error('The browser did not return the strip image');
    }
    const stripPng = Buffer.from(data, 'base64');
    pieces.push({
      top: strip.top,
      height: strip.height,
      pixels: await rawRowsOf(stripPng, 0, strip.height),
    });
  }
  return pieces;
}

// Walks down the page in windows and keeps the middle band of each window. It stops when the bottom or
// the checked height is reached, or when the page does not scroll where it was asked to. In that case the
// rest of the page is returned as "remaining rows", so the caller can capture it the slow way.
async function captureByScrolling(
  world: IsolatedWorld,
  limit: TimeLimit,
): Promise<{ pieces: RawPiece[]; coveredEnd: number; lastReading: ScrollReading }> {
  const pieces: RawPiece[] = [];
  let coveredEnd = 0;
  let isFirstWindow = true;
  for (;;) {
    // Each later window starts so that its middle band begins where the previous band ended.
    const scrollTop = isFirstWindow ? 0 : coveredEnd - EDGE_ROWS;
    const { reading, png, isStable } = await captureWindow(world, limit, scrollTop);
    const checkedHeight = Math.min(reading.scrollHeight, MAXIMUM_CHECKED_HEIGHT);
    const reachesBottom = reading.scrollY + reading.viewportHeight >= reading.scrollHeight;
    // The page did not move as asked (a locked scroll), or it jumped past rows that are not captured yet.
    const isScrolledAsAsked = reachesBottom || reading.scrollY >= scrollTop;
    const isContinuous = reading.scrollY <= coveredEnd;
    // An unstable picture shows a part of the page that is not known, so the walk stops there as well.
    if (!isStable || !isScrolledAsAsked || !isContinuous) {
      return { pieces, coveredEnd, lastReading: reading };
    }
    const bandStart = coveredEnd;
    const bandEnd = reachesBottom
      ? checkedHeight
      : Math.min(reading.scrollY + EDGE_ROWS + BAND_ROWS, checkedHeight);
    const bandHeight = bandEnd - bandStart;
    // The band is cut from the window at the place the window actually shows.
    const pixels = await rawRowsOf(png, bandStart - reading.scrollY, bandHeight);
    pieces.push({ top: bandStart, height: bandHeight, pixels });
    coveredEnd = bandEnd;
    isFirstWindow = false;
    if (coveredEnd >= checkedHeight) {
      return { pieces, coveredEnd, lastReading: reading };
    }
  }
}

// Puts the pieces on one white picture at their document rows and encodes it as PNG once. Later pieces
// overwrite the rows they share with earlier ones; the shared rows are the same page content.
async function stitchPieces(pieces: readonly RawPiece[], height: number): Promise<Buffer> {
  const canvas = Buffer.alloc(VIEWPORT_WIDTH * height * CHANNELS, WHITE);
  const rowBytes = VIEWPORT_WIDTH * CHANNELS;
  for (const piece of pieces) {
    piece.pixels.copy(canvas, piece.top * rowBytes, 0, piece.height * rowBytes);
  }
  return sharp(canvas, {
    raw: { width: VIEWPORT_WIDTH, height, channels: CHANNELS },
  })
    .png()
    .toBuffer();
}

// Captures the whole page. The page is scrolled in windows, which Chrome captures quickly; only a page
// that cannot be scrolled falls back to the slow clipped captures for the rest. The page is put back at
// the top afterwards. A page that never stops running makes these calls wait; the caller races the
// whole call against the time limit.
export async function captureFullPage(
  context: BrowserContext,
  page: Page,
  limit: TimeLimit,
): Promise<FullPageCapture> {
  return withIsolatedWorld(context, page, async (world) => {
    const scrolled = await captureByScrolling(world, limit);
    const checkedHeight = Math.min(scrolled.lastReading.scrollHeight, MAXIMUM_CHECKED_HEIGHT);
    const pieces = [...scrolled.pieces];
    if (scrolled.coveredEnd < checkedHeight) {
      pieces.push(
        ...(await captureRemainingRows(world, limit, scrolled.coveredEnd, checkedHeight)),
      );
    }
    await limit.race(scrollToAndRead(world, 0));
    return {
      png: await stitchPieces(pieces, checkedHeight),
      isHeightLimited: scrolled.lastReading.scrollHeight > MAXIMUM_CHECKED_HEIGHT,
      isWiderThanViewport: scrolled.lastReading.scrollWidth > VIEWPORT_WIDTH,
      height: checkedHeight,
    };
  });
}
