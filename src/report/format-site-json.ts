import type { SiteReport } from './site-report.js';

// Machine-readable output for --json of a site check. It keeps every page, finding and skipped address.
// The JSON escapes control characters by itself, so the texts are kept as they were found.
export function formatSiteJson(report: SiteReport): string {
  const { result } = report;
  const document = {
    mode: report.mode,
    startUrl: result.startUrl,
    siteOrigin: result.siteOrigin,
    isComplete: result.isComplete,
    incompleteReasons: result.incompleteReasons,
    robotsStatus: result.robotsStatus,
    elapsedMilliseconds: result.elapsedMilliseconds,
    counts: result.counts,
    warnings: result.warnings,
    groups: result.groups,
    pages: result.pages.map((page) => ({
      url: page.url,
      finalUrl: page.finalUrl,
      depth: page.depth,
      title: page.title,
      status: page.status,
      reason: page.reason,
      warnings: page.warnings,
      textureAreas: page.textureAreas,
      findings: page.findings.map((entry) => ({
        channel: entry.finding.channel,
        rule: entry.finding.rule,
        text: entry.finding.text,
        evidence: entry.finding.evidence,
        box: entry.finding.box,
        isCommonUiPattern: entry.finding.isCommonUiPattern,
        action: entry.decision.action,
        reason: entry.decision.reason,
      })),
    })),
    skipped: result.skipped,
    xrayFiles: report.xrayFiles,
    xrayProblems: report.xrayProblems,
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}
