import type { Box, Finding } from '../core/finding.js';
import type { Decision, PolicyMode } from '../core/policy.js';
import type { OcrEngine } from './ocr-engine.js';

// Formats the tool reads and writes. The output has the same format as the input.
export const SCREENSHOT_FORMATS = ['png', 'jpeg', 'webp'] as const;

export type ScreenshotFormat = (typeof SCREENSHOT_FORMATS)[number];

// A Buffer holds the image bytes. A string is a path to an image file.
export type ScreenshotInput = Buffer | string;

// The default values are named here, so the public docs and the code cannot drift apart.
export const DEFAULT_SCREENSHOT_MODE: PolicyMode = 'balanced';
export const DEFAULT_OCR_TIMEOUT_MILLISECONDS = 30_000;
// A page of 1280 by 40000 pixels, the tallest one the scan captures, has 51.2 million. It fits with room to spare.
export const DEFAULT_MAXIMUM_PIXEL_COUNT = 64_000_000;

export interface ScreenshotOptions {
  // 'report' changes nothing, 'balanced' paints over the found areas, 'strict' also flattens
  // every faint pixel of the image. Default: 'balanced'.
  readonly mode?: PolicyMode;
  // How long OCR may run before the check is stopped. Default: 30 seconds.
  readonly ocrTimeoutMilliseconds?: number;
  // Images with more pixels are refused. Default: 64 million.
  readonly maximumPixelCount?: number;
  // A ready OCR engine to reuse (for example in tests or batch jobs). The caller then closes it
  // itself. Without it, the function creates an engine only when OCR is needed and closes it.
  readonly ocrEngine?: OcrEngine;
}

// A finding together with the decision the policy made for it.
export interface ReviewedFinding {
  readonly finding: Finding;
  readonly decision: Decision;
}

export interface ScreenshotScanResult {
  readonly format: ScreenshotFormat;
  readonly width: number;
  readonly height: number;
  readonly findings: readonly ReviewedFinding[];
  // False when the check did not finish. Then "no findings" does not mean "clean".
  readonly isComplete: boolean;
  readonly incompleteReason: string | null;
  // Picture areas (photos, busy patterns) whose faint content was not read as text. Nothing is claimed
  // about them: use strict mode to flatten their faint pixels.
  readonly textureAreas: readonly Box[];
}

export interface ScreenshotCleanResult extends ScreenshotScanResult {
  // The cleaned image in the input format, without metadata.
  readonly image: Buffer;
  readonly mode: PolicyMode;
  // True when every faint pixel of the whole image was flattened. This happens in 'strict' mode,
  // and in 'balanced' mode when the check did not finish.
  readonly isWholeImageFlattened: boolean;
  readonly changedPixelCount: number;
}
