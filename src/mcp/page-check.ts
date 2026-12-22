import type { PolicyMode } from '../core/policy.js';
import { type CollectedFrames, collectFramesInPage } from '../dom/collect-frames.js';
import { analyzeCollectedFrames, PAGE_SCRIPTS } from '../dom/scan-dom.js';
import { CheckFailure } from './check-failure.js';
import { type PageFindings, pageFindingsOf } from './page-findings.js';
import { allText, type ToolResult } from './tool-result.js';

// The code sent to the server's browser_run_code_unsafe. It runs the same collector as scanDom, inside the
// server process, and returns the collected frames as JSON. The collector is passed as text, because the
// server has no access to this package.
export function buildCollectionCode(): string {
  return `async (page) => (${collectFramesInPage.toString()})(page, page.frames(), ${JSON.stringify(PAGE_SCRIPTS)})`;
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

// Reads the collected frames from the result text. The server writes "### Result" and then the value as
// one line of JSON, so the first line after the heading is the value. Every field is checked, because the
// value decides what is analyzed: a malformed answer fails the check.
export function collectedFramesOf(result: ToolResult): CollectedFrames {
  const lines = allText(result).split('\n');
  const headingIndex = lines.indexOf('### Result');
  const valueLine = headingIndex === -1 ? undefined : lines[headingIndex + 1];
  if (valueLine === undefined) {
    throw new CheckFailure('The page check returned no result.');
  }
  const value: unknown = JSON.parse(valueLine);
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

export type PageCheckOutcome =
  | { readonly kind: 'checked'; readonly findings: PageFindings }
  | { readonly kind: 'dialog'; readonly dialogs: readonly OpenDialog[] };

// Reads the answer of the collection code. Any failure throws CheckFailure, and the caller then withholds
// the content. A dialog that blocks the page is reported as its own outcome, because the dialog is shown.
export function readPageCheck(result: ToolResult, mode: PolicyMode): PageCheckOutcome {
  if (isModalStateResult(result)) {
    return { kind: 'dialog', dialogs: openDialogsOf(result) };
  }
  if (result.isError === true) {
    throw new CheckFailure('The page could not be checked.');
  }
  const scan = analyzeCollectedFrames(collectedFramesOf(result));
  if (scan.truncated) {
    throw new CheckFailure('The page is too large to be checked completely.');
  }
  return { kind: 'checked', findings: pageFindingsOf(scan, mode) };
}
