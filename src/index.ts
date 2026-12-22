// Public API of the package. Everything else under src/ is internal and may change.

export type { Box, Channel, Finding, HiddenTextRule } from './core/finding.js';
export type { Decision, DecisionReason, PolicyMode } from './core/policy.js';
export { cleanScreenshot } from './pixels/clean.js';
export { ScreenshotInputError } from './pixels/errors.js';
export type { OcrEngine, OcrWord } from './pixels/ocr-engine.js';
export { createOcrEngine } from './pixels/ocr-engine.js';
export { scanScreenshot } from './pixels/scan.js';
export type {
  ReviewedFinding,
  ScreenshotCleanResult,
  ScreenshotFormat,
  ScreenshotInput,
  ScreenshotOptions,
  ScreenshotScanResult,
} from './pixels/types.js';
