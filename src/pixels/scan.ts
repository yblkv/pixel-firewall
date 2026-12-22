import { analyzeScreenshot } from './analyze.js';
import type { ScreenshotInput, ScreenshotOptions, ScreenshotScanResult } from './types.js';

// Finds hidden text on a screenshot and changes nothing. Use cleanScreenshot() to also paint it over.
export async function scanScreenshot(
  input: ScreenshotInput,
  options: ScreenshotOptions = {},
): Promise<ScreenshotScanResult> {
  const analysis = await analyzeScreenshot(input, options);
  return {
    format: analysis.format,
    width: analysis.image.width,
    height: analysis.image.height,
    findings: analysis.findings,
    isComplete: analysis.isComplete,
    incompleteReason: analysis.incompleteReason,
    textureAreas: analysis.textureAreas,
  };
}
