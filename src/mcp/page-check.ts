import type { Box } from '../core/finding.js';
import type { PolicyMode } from '../core/policy.js';
import { analyzeCollectedFrames } from '../dom/analyze-collected.js';
import {
  type CollectedFrames,
  collectFramesInPage,
  openFrameWorlds,
} from '../dom/collect-frames.js';
import { captureBoxImages, isBoxOnScreen } from '../dom/paint/capture-boxes.js';
import { probePageTexts } from '../dom/paint/probe-page.js';
import type { ProbeRequest, ProbeResult } from '../dom/paint/probe-types.js';
import { type PixelProbe, resolvePendingTexts } from '../dom/paint/resolve-pending.js';
import { buildDomScanResult, PAGE_SCRIPTS } from '../dom/scan-dom.js';
import { CheckFailure } from './check-failure.js';
import { type PageFindings, pageFindingsOf } from './page-findings.js';
import { allText, type ToolResult } from './tool-result.js';

// The code sent to the server's browser_run_code_unsafe. It runs the same collector as scanDom, inside the
// server process, and returns the collected frames as JSON. The collector and the helper it calls are passed as
// text, because the server has no access to this package.
export function buildCollectionCode(): string {
  return `async (page) => {
  const openFrameWorlds = (${openFrameWorlds.toString()});
  const collectFramesInPage = (${collectFramesInPage.toString()});
  return collectFramesInPage(page, page.frames(), ${JSON.stringify(PAGE_SCRIPTS)});
}`;
}

// The code that takes the pictures of the texts and hides them pass by pass, then reads the texts again, in one
// server call, so that all the pictures are taken from the same page. The helpers are declared in the code, in the
// order they need each other, because the server has no access to this package.
export function buildProbeCode(request: ProbeRequest): string {
  return `async (page) => {
  const openFrameWorlds = (${openFrameWorlds.toString()});
  const isBoxOnScreen = (${isBoxOnScreen.toString()});
  const captureBoxImages = (${captureBoxImages.toString()});
  const probePageTexts = (${probePageTexts.toString()});
  return probePageTexts(page, page.frames(), ${JSON.stringify(request)}, ${JSON.stringify(PAGE_SCRIPTS)});
}`;
}

// A dialog that is open on the page. Its message is page text, so it is cleaned before it is shown.
export interface OpenDialog {
  readonly type: string;
  readonly message: string;
}

// The server's answer when the page has an open dialog. Every tool then refuses to run.
const MODAL_STATE_MARKER = 'does not handle the modal state';
// One line of the modal state section, for example: ["alert" dialog with message "Hello"]
const OPEN_DIALOG_PATTERN = /\["([^"]+)" dialog with message "((?:[^"\\]|\\.)*)"\]/g;

export function isModalStateResult(result: ToolResult): boolean {
  return allText(result).includes(MODAL_STATE_MARKER);
}

export function openDialogsOf(result: ToolResult): OpenDialog[] {
  const dialogs: OpenDialog[] = [];
  for (const match of allText(result).matchAll(OPEN_DIALOG_PATTERN)) {
    dialogs.push({ type: match[1] ?? 'dialog', message: (match[2] ?? '').replace(/\\(.)/g, '$1') });
  }
  return dialogs;
}

// True for one collected frame with every field of the collector's output.
function isCollectedUnit(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const origin: unknown = 'origin' in value ? value.origin : undefined;
  return (
    'frameId' in value &&
    typeof value.frameId === 'string' &&
    'url' in value &&
    typeof value.url === 'string' &&
    'factsJson' in value &&
    typeof value.factsJson === 'string' &&
    'isMainFrame' in value &&
    typeof value.isMainFrame === 'boolean' &&
    typeof origin === 'object' &&
    origin !== null &&
    'x' in origin &&
    typeof origin.x === 'number' &&
    'y' in origin &&
    typeof origin.y === 'number'
  );
}

// True for one frame that could not be read, with its url and the reason.
function isSkippedFrame(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'url' in value &&
    typeof value.url === 'string' &&
    'reason' in value &&
    typeof value.reason === 'string'
  );
}

// True for a box with its four numbers.
function isBox(value: unknown): value is Box {
  return (
    typeof value === 'object' &&
    value !== null &&
    'x' in value &&
    typeof value.x === 'number' &&
    'y' in value &&
    typeof value.y === 'number' &&
    'width' in value &&
    typeof value.width === 'number' &&
    'height' in value &&
    typeof value.height === 'number'
  );
}

// True for one pass of the probe answer: three lists of pictures, the word boxes of each target, and whether the page
// stayed still for each capture.
function isProbePass(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const isImageList = (list: unknown): boolean =>
    Array.isArray(list) && list.every((image) => typeof image === 'string');
  const isWordBoxesOfTarget = (item: unknown): boolean =>
    item === null || (Array.isArray(item) && item.every(isBox));
  const isSettledList = (list: unknown): boolean =>
    Array.isArray(list) && list.every((settled) => typeof settled === 'boolean');
  return (
    'beforeImages' in value &&
    isImageList(value.beforeImages) &&
    'hiddenImages' in value &&
    isImageList(value.hiddenImages) &&
    'afterImages' in value &&
    isImageList(value.afterImages) &&
    'wordBoxes' in value &&
    Array.isArray(value.wordBoxes) &&
    value.wordBoxes.every(isWordBoxesOfTarget) &&
    'isSettled' in value &&
    isSettledList(value.isSettled)
  );
}

// The value the server returned: the first line after "### Result", as JSON. A missing value fails the check.
function resultValueOf(result: ToolResult): unknown {
  const lines = allText(result).split('\n');
  const headingIndex = lines.indexOf('### Result');
  const valueLine = headingIndex === -1 ? undefined : lines[headingIndex + 1];
  if (valueLine === undefined) {
    throw new CheckFailure('The page check returned no result.');
  }
  return JSON.parse(valueLine);
}

// Reads the collected frames from the value. Every field is checked, because the value decides what is
// analyzed: a malformed answer fails the check.
function collectedFramesOfValue(value: unknown): CollectedFrames {
  const units =
    typeof value === 'object' && value !== null && 'units' in value ? value.units : undefined;
  const skippedFrames =
    typeof value === 'object' && value !== null && 'skippedFrames' in value
      ? value.skippedFrames
      : undefined;
  if (
    !Array.isArray(units) ||
    !Array.isArray(skippedFrames) ||
    !units.every(isCollectedUnit) ||
    !skippedFrames.every(isSkippedFrame)
  ) {
    throw new CheckFailure('The page check returned an unexpected result.');
  }
  return { units, skippedFrames };
}

export function collectedFramesOf(result: ToolResult): CollectedFrames {
  return collectedFramesOfValue(resultValueOf(result));
}

// Reads the answer of buildProbeCode: the pictures of each pass, the pictures of the stroke texts, and whether each
// text is still in place. Every field is checked, because a malformed answer would be judged as a page.
export function readPixelProbe(result: ToolResult): ProbeResult {
  if (result.isError === true) {
    throw new CheckFailure('The page could not be checked: the screenshots failed.');
  }
  const value = resultValueOf(result);
  if (
    typeof value !== 'object' ||
    value === null ||
    !('passes' in value) ||
    !Array.isArray(value.passes) ||
    !value.passes.every(isProbePass) ||
    !('strokeImages' in value) ||
    !Array.isArray(value.strokeImages) ||
    !value.strokeImages.every((image) => typeof image === 'string') ||
    !('strokeIsSettled' in value) ||
    !Array.isArray(value.strokeIsSettled) ||
    !value.strokeIsSettled.every((settled) => typeof settled === 'boolean') ||
    !('placesFound' in value) ||
    !Array.isArray(value.placesFound) ||
    !value.placesFound.every((found) => typeof found === 'boolean')
  ) {
    throw new CheckFailure('The page check returned an unexpected result.');
  }
  // The checks above prove the shape, so the value is read as a probe answer.
  return value as ProbeResult;
}

export type PageCheckOutcome =
  | { readonly kind: 'checked'; readonly findings: PageFindings }
  | { readonly kind: 'dialog'; readonly dialogs: readonly OpenDialog[] };

// Reads the answer of the collection code. Any failure throws CheckFailure, and the caller then withholds
// the content. A dialog that blocks the page is reported as its own outcome, because the dialog is shown.
// The pixel probe takes the pictures of the pending texts (see resolvePendingTexts).
export async function readPageCheck(
  result: ToolResult,
  mode: PolicyMode,
  pixelProbe: PixelProbe,
): Promise<PageCheckOutcome> {
  if (isModalStateResult(result)) {
    return { kind: 'dialog', dialogs: openDialogsOf(result) };
  }
  if (result.isError === true) {
    throw new CheckFailure('The page could not be checked.');
  }
  const resolved = await resolvePendingTexts(
    analyzeCollectedFrames(collectedFramesOf(result)),
    pixelProbe,
  );
  const scan = buildDomScanResult(resolved.analysis, resolved.located, resolved.movingTextCount);
  if (scan.truncated) {
    throw new CheckFailure('The page is too large to be checked completely.');
  }
  return { kind: 'checked', findings: pageFindingsOf(scan, mode) };
}
