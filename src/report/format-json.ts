import type { CleanReport } from './report.js';

// Machine-readable output for --json. JSON escapes control characters by itself, so the text is
// kept as it was found and the consumer decides how to show it.
export function formatJsonReport(report: CleanReport): string {
  const findings = report.findings.map((entry) => ({
    channel: entry.finding.channel,
    rule: entry.finding.rule,
    text: entry.finding.text,
    evidence: entry.finding.evidence,
    box: entry.finding.box,
    isCommonUiPattern: entry.finding.isCommonUiPattern,
    action: entry.decision.action,
    reason: entry.decision.reason,
  }));
  const document = {
    mode: report.mode,
    isComplete: report.isComplete,
    incompleteReason: report.incompleteReason,
    changedPixelCount: report.changedPixelCount,
    isWholeImageFlattened: report.isWholeImageFlattened,
    textureAreas: report.textureAreas,
    outputFile: report.outputFile,
    findings,
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}
