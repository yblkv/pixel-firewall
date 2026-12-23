import type { Browser } from 'playwright-core';
import type { Box } from '../core/finding.js';
import type { PolicyMode } from '../core/policy.js';
import type { SkippedFrame } from '../dom/scan-dom.js';
import type { OcrEngine } from '../pixels/ocr-engine.js';
import type { ReviewedFinding } from '../pixels/types.js';

// Why a check is not complete. A complete check that found nothing is the only "clean" answer.
export const INCOMPLETE_REASONS = [
  'truncated',
  'skipped-frames',
  'time-limit',
  'ocr-not-finished',
  'height-limit',
  'page-changed',
] as const;

export type IncompleteReason = (typeof INCOMPLETE_REASONS)[number];

// A finding of the page check. The DOM channel and the pixel channel share this type.
export interface ScanFinding extends ReviewedFinding {
  // True when the text is on the screenshot. Every pixel finding is, by definition. A DOM finding is when
  // the pixel check found the same text in the same place.
  readonly isSeenOnScreenshot: boolean;
}

export interface ScanPageOptions {
  // Default: 'balanced', the same as for clean.
  readonly mode?: PolicyMode;
  // One limit for the whole check, including the browser start and the closing. Default: 90 seconds.
  readonly timeoutMilliseconds?: number;
  // Starts the browser. The signal is aborted when the time limit comes during the start; the start must then
  // stop and kill its own browser. Tests replace it to check that the browser is always closed. Default: the
  // project's launchBrowser().
  readonly launchBrowser?: (signal: AbortSignal) => Promise<Browser>;
  // A browser started by the caller, for example to check many pages with one browser. It is used for
  // this check and is NOT closed here. The browser context of the check is always closed.
  readonly browser?: Browser;
  // An OCR engine started by the caller. It is used when OCR is needed and is NOT closed here.
  readonly ocrEngine?: OcrEngine;
}

export interface ScanPageResult {
  readonly finalUrl: string;
  readonly title: string;
  readonly findings: readonly ScanFinding[];
  readonly isComplete: boolean;
  readonly incompleteReasons: readonly IncompleteReason[];
  // Facts that do not make the check incomplete, but the reader should know, for example a load that
  // did not finish in time or an HTTP error page.
  readonly warnings: readonly string[];
  readonly skippedFrames: readonly SkippedFrame[];
  // Web addresses (http and https) from the links of the page, without fragments and without duplicates.
  readonly links: readonly string[];
  // Picture areas (photos, busy patterns) whose faint content was not read as text. Nothing is claimed
  // about them, so they do not change the verdict; the report says how many there are.
  readonly textureAreas: readonly Box[];
  // HTTP status of the main document, for example 200, 404 or 429. Absent for a local file, and when the
  // server gave no answer, so a caller never reads a made-up status.
  readonly httpStatus?: number;
  // The full-page PNG that the pixel check read, in document coordinates. Null when the time limit
  // ended the check before the screenshot was taken.
  readonly screenshot: Buffer | null;
}
