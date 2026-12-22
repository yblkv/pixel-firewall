import { escapeTerminalText } from './escape-terminal.js';
import type { CleanReport } from './report.js';

// Plain text without boxes or emoji: it has to be readable in any terminal and in a log file.
export function formatHumanReport(report: CleanReport): string {
  const lines: string[] = [];
  if (report.findings.length === 0) {
    lines.push('No hidden text found.');
  } else {
    lines.push(`Found ${report.findings.length} hidden text area(s).`);
    report.findings.forEach((entry, index) => {
      const { finding, decision } = entry;
      lines.push(`${index + 1}. ${finding.rule}: ${decision.action} (${decision.reason})`);
      lines.push(`   evidence: ${escapeTerminalText(finding.evidence)}`);
      if (finding.box !== null) {
        const { x, y, width, height } = finding.box;
        lines.push(`   box: x=${x} y=${y} width=${width} height=${height}`);
      }
      lines.push(`   text: "${escapeTerminalText(finding.text)}"`);
    });
  }

  // Faint content on photos and busy patterns is not read as text. Say so, instead of looking clean.
  if (report.textureAreas.length > 0) {
    lines.push(
      `Not read: ${report.textureAreas.length} textured area(s), such as photos. Use --mode strict to flatten faint pixels there.`,
    );
  }

  if (report.mode === 'report') {
    lines.push('Report mode: the image was not changed.');
  } else {
    const flattenNote = report.isWholeImageFlattened ? ' (whole image)' : '';
    lines.push(`Painted over ${report.changedPixelCount} pixel(s)${flattenNote}.`);
  }
  if (report.outputFile !== null) {
    lines.push(`Saved: ${escapeTerminalText(report.outputFile)}`);
  }
  if (!report.isComplete) {
    lines.push(
      `Check did not finish: ${escapeTerminalText(report.incompleteReason ?? 'unknown reason')}`,
    );
    lines.push('The result is not known to be clean.');
  }
  return `${lines.join('\n')}\n`;
}
