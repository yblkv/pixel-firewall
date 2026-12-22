import type { ScanReport } from './scan-report.js';

// Machine-readable output for --json. JSON escapes control characters by itself, so every text is kept
// as it was found and the consumer decides how to show it.
export function formatScanJson(report: ScanReport): string {
  const { result } = report;
  const document = {
    url: result.finalUrl,
    title: result.title,
    // Always present: null for a local file, or when the server gave no answer.
    httpStatus: result.httpStatus ?? null,
    mode: report.mode,
    isComplete: result.isComplete,
    incompleteReasons: result.incompleteReasons,
    warnings: result.warnings,
    textureAreas: result.textureAreas,
    links: result.links,
    skippedFrames: result.skippedFrames.map((skippedFrame) => ({
      url: skippedFrame.url,
      reason: skippedFrame.reason,
    })),
    xrayFile: report.xrayFile,
    findings: result.findings.map((entry) => ({
      channel: entry.finding.channel,
      rule: entry.finding.rule,
      text: entry.finding.text,
      evidence: entry.finding.evidence,
      box: entry.finding.box,
      isCommonUiPattern: entry.finding.isCommonUiPattern,
      isSeenOnScreenshot: entry.isSeenOnScreenshot,
      action: entry.decision.action,
      reason: entry.decision.reason,
    })),
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}
