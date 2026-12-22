import { INCOMPLETE_REASON_TEXT } from '../scan/incomplete-reason-text.js';
import type { ScanFinding } from '../scan/scan-types.js';
import type { ScanReport } from './scan-report.js';
import { showText } from './show-text.js';

function describePlace(finding: ScanFinding): string {
  const box = finding.finding.box;
  if (box === null) {
    return 'place: unknown';
  }
  // Whole pixels are enough for a person. The JSON output keeps the exact values.
  return `place: x=${Math.round(box.x)} y=${Math.round(box.y)} width=${Math.round(box.width)} height=${Math.round(box.height)}`;
}

function describeBlockedFinding(entry: ScanFinding, number: number): string[] {
  const seenNote = entry.isSeenOnScreenshot ? ', seen on screenshot' : '';
  return [
    `${number}. ${entry.finding.rule} (${entry.finding.channel}, ${entry.decision.reason})${seenNote}`,
    `   evidence: ${showText(entry.finding.evidence)}`,
    `   ${describePlace(entry)}`,
    `   text: "${showText(entry.finding.text)}"`,
  ];
}

// Plain text without boxes or emoji: it reads the same in any terminal and in a log file. The blocked
// findings come first, then one line for the harmless ones.
export function formatScanHuman(report: ScanReport): string {
  const { result } = report;
  const lines: string[] = [];
  const blockedFindings = result.findings.filter((entry) => entry.decision.action === 'block');
  const harmlessCount = result.findings.length - blockedFindings.length;

  lines.push(`Page: ${showText(result.title) || '(no title)'}`);
  lines.push(`Address: ${showText(result.finalUrl)}`);

  if (blockedFindings.length === 0) {
    lines.push('No blocked hidden text found.');
  } else {
    lines.push(`Blocked: ${blockedFindings.length}`);
    blockedFindings.forEach((entry, index) => {
      lines.push(...describeBlockedFinding(entry, index + 1));
    });
  }
  if (harmlessCount > 0) {
    lines.push(`${harmlessCount} other hidden spot(s) look harmless. Use --json to list them all.`);
  }
  // Not a verdict: photos are not read as text, so they are only counted here.
  if (result.textureAreas.length > 0) {
    lines.push(`Not read: ${result.textureAreas.length} textured area(s), such as photos.`);
  }

  for (const warning of result.warnings) {
    lines.push(`Warning: ${showText(warning)}`);
  }
  for (const skippedFrame of result.skippedFrames) {
    lines.push(
      `Frame not checked: ${showText(skippedFrame.url)} (${showText(skippedFrame.reason)})`,
    );
  }
  if (!result.isComplete) {
    lines.push('Check did not finish:');
    for (const reason of result.incompleteReasons) {
      lines.push(`  - ${INCOMPLETE_REASON_TEXT[reason]}`);
    }
    lines.push('The result is not known to be clean.');
  }
  if (report.xrayFile !== null) {
    lines.push(`X-ray: ${showText(report.xrayFile)}`);
  }
  return `${lines.join('\n')}\n`;
}
