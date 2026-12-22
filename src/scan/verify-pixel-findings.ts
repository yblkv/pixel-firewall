import type { BrowserContext, Page } from 'playwright-core';
import sharp from 'sharp';
import type { Box } from '../core/finding.js';
import type { PolicyMode } from '../core/policy.js';
import type { OcrEngine } from '../pixels/ocr-engine.js';
import { scanScreenshot } from '../pixels/scan.js';
import type { ReviewedFinding } from '../pixels/types.js';
import { VIEWPORT_HEIGHT, VIEWPORT_WIDTH } from './constants.js';
import { captureViewport, type FullPageCapture, type ViewportPicture } from './full-page.js';
import { withIsolatedWorld } from './isolated-world.js';
import { isPlaceConfirmed } from './pixel-confirmation.js';
import { scrollToAndRead } from './scroll-reading.js';
import type { TimeLimit } from './time-limit.js';
import { planVerificationStops } from './verification-stops.js';
import {
  MAXIMUM_VERIFICATION_STOPS,
  VERIFICATION_PAUSE_MILLISECONDS,
} from './verify-dom-findings.js';
import { waitMilliseconds } from './wait.js';

// Bytes per pixel of the raw picture: red, green and blue.
const CHANNELS = 3;

export interface PixelVerificationSettings {
  readonly mode: PolicyMode;
  readonly ocrEngine: OcrEngine | undefined;
  readonly limit: TimeLimit;
}

export interface PixelVerificationResult {
  // The findings with the confirmed blocks removed.
  readonly findings: readonly ReviewedFinding[];
  // The full-page picture with the new viewport pictures put in their places.
  readonly screenshot: Buffer;
}

// The first picture of a page can be taken while the page is still animating: a fade-in that has not
// finished makes faint letters look hidden. So each blocked place is looked at again, the way the DOM
// findings are: the page is scrolled to it, given a pause to finish its animation, and the place is read
// again. A block is removed only when the new picture shows clearly visible text there and no pixel block
// still covers the place. A place that is still faint, or that is empty, keeps its block.
export async function verifyBlockedPixelFindings(
  context: BrowserContext,
  page: Page,
  capture: FullPageCapture,
  findings: readonly ReviewedFinding[],
  settings: PixelVerificationSettings,
): Promise<PixelVerificationResult> {
  const candidates = findings.flatMap((entry) =>
    entry.decision.action === 'block' && entry.finding.box !== null
      ? [{ entry, box: entry.finding.box }]
      : [],
  );
  if (candidates.length === 0) {
    return { findings, screenshot: capture.png };
  }
  const plan = planVerificationStops(candidates, MAXIMUM_VERIFICATION_STOPS);

  const confirmed = new Set<ReviewedFinding>();
  const checkedPictures: ViewportPicture[] = [];
  await withIsolatedWorld(context, page, async (world) => {
    for (const stop of plan.stops) {
      await settings.limit.race(scrollToAndRead(world, stop.scrollTop));
      await settings.limit.race(waitMilliseconds(VERIFICATION_PAUSE_MILLISECONDS));
      const picture = await captureViewport(world, settings.limit);
      const pictureScan = await settings.limit.race(
        scanScreenshot(picture.png, {
          mode: settings.mode,
          ocrTimeoutMilliseconds: Math.max(1, settings.limit.remainingMilliseconds()),
          ...(settings.ocrEngine === undefined ? {} : { ocrEngine: settings.ocrEngine }),
        }),
      );
      // A picture whose check did not finish, or that was taken while the page kept moving, cannot confirm
      // anything, so its places stay blocked. A moving page would put the text on another row than the
      // reading says, and the text could be confirmed at a place where it is not.
      if (!pictureScan.isComplete || !picture.isStable) {
        continue;
      }
      checkedPictures.push(picture);
      for (const item of stop.items) {
        // Coordinates in the new picture: the document row minus the row the picture starts at.
        const placeBox: Box = {
          x: item.box.x,
          y: item.box.y - picture.reading.scrollY,
          width: item.box.width,
          height: item.box.height,
        };
        if (!isInsideViewport(placeBox)) {
          continue;
        }
        const placeRgbBytes = await settings.limit.race(rgbBytesOf(picture.png, placeBox));
        if (isPlaceConfirmed(placeBox, pictureScan.findings, placeRgbBytes)) {
          confirmed.add(item.entry);
        }
      }
    }
    await settings.limit.race(scrollToAndRead(world, 0));
  });

  const screenshot =
    checkedPictures.length === 0
      ? capture.png
      : await putPicturesInPlace(capture.png, capture.height, checkedPictures);
  return {
    findings: findings.filter((entry) => !confirmed.has(entry)),
    screenshot,
  };
}

// True when the place lies completely inside the viewport picture. A place outside it was not seen, so
// it cannot be confirmed.
function isInsideViewport(box: Box): boolean {
  return (
    box.width >= 1 &&
    box.height >= 1 &&
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= VIEWPORT_WIDTH &&
    box.y + box.height <= VIEWPORT_HEIGHT
  );
}

// The raw red, green, blue bytes of a part of a picture.
async function rgbBytesOf(png: Buffer, box: Box): Promise<Buffer> {
  return sharp(png)
    .extract({ left: box.x, top: box.y, width: box.width, height: box.height })
    .removeAlpha()
    .raw()
    .toBuffer();
}

// Copies the viewport pictures over their rows of the full-page picture. The page is decoded and encoded
// once, because encoding a tall page again for every stop would cost seconds.
export async function putPicturesInPlace(
  png: Buffer,
  height: number,
  pictures: readonly ViewportPicture[],
): Promise<Buffer> {
  const { data } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rowBytes = VIEWPORT_WIDTH * CHANNELS;
  for (const picture of pictures) {
    // A picture taken at the bottom of the page can reach below the checked height. Only the rows that
    // the full-page picture has are copied.
    const rows = Math.min(VIEWPORT_HEIGHT, height - picture.reading.scrollY);
    if (rows <= 0) {
      continue;
    }
    const pictureBytes = await rgbBytesOf(picture.png, {
      x: 0,
      y: 0,
      width: VIEWPORT_WIDTH,
      height: rows,
    });
    pictureBytes.copy(data, picture.reading.scrollY * rowBytes);
  }
  return sharp(data, { raw: { width: VIEWPORT_WIDTH, height, channels: CHANNELS } })
    .png()
    .toBuffer();
}
