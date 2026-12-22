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
export { scanPage } from './scan/scan-page.js';
export type {
  IncompleteReason,
  ScanFinding,
  ScanPageOptions,
  ScanPageResult,
} from './scan/scan-types.js';
export type { WholeSiteScanOptions } from './scan/scan-whole-site.js';
export { scanWholeSite } from './scan/scan-whole-site.js';
export { scanSite } from './site/scan-site.js';
export type {
  FindingGroup,
  IncompleteReason as SiteIncompleteReason,
  ScanSiteOptions,
  SitePageRecord,
  SiteScanCounts,
  SiteScanPageResult,
  SiteScanProgress,
  SiteScanResult,
  SkippedAddress,
} from './site/site-types.js';
