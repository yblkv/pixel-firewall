import sharp from 'sharp';
import type { ReviewedFinding } from '../pixels/types.js';
import type { IncompleteReason } from '../scan/scan-types.js';
import { readBusyMap } from './busy-map.js';
import { PANEL_HEIGHT, PANEL_WIDTH } from './layout.js';
import { buildXrayPlan } from './plan.js';
import { renderXrayFrames } from './render-frames.js';
import type { XrayAnimation } from './types.js';
import { chooseWindow } from './window.js';

export interface CreateXrayInput {
  readonly findings: readonly ReviewedFinding[];
  // The full-page PNG from the scan.
  readonly screenshot: Buffer;
  readonly incompleteReasons: readonly IncompleteReason[];
}

// Builds the X-ray of a scanned page: picks the window, crops the picture, lays out the frames and
// draws the animation.
export async function createXrayAnimation(input: CreateXrayInput): Promise<XrayAnimation> {
  const metadata = await sharp(input.screenshot).metadata();
  if (metadata.width === undefined || metadata.height === undefined) {
    throw new Error('The screenshot has no size, so no X-ray can be drawn');
  }
  const blockedBoxes = input.findings.flatMap((entry) =>
    entry.decision.action === 'block' && entry.finding.box !== null ? [entry.finding.box] : [],
  );
  const window = chooseWindow(blockedBoxes, metadata.height);
  const windowPng = await sharp(input.screenshot)
    .extract({ left: 0, top: window.top, width: metadata.width, height: window.height })
    .png()
    .toBuffer();

  // The frames are placed by looking at the same picture the reader sees, at the panel size.
  const busyMap = await readBusyMap(windowPng, PANEL_WIDTH, PANEL_HEIGHT);
  const plan = buildXrayPlan({
    findings: input.findings,
    window,
    screenshotDataUrl: `data:image/png;base64,${windowPng.toString('base64')}`,
    busyMap,
    incompleteReasons: input.incompleteReasons,
  });
  return { frames: await renderXrayFrames(plan) };
}
