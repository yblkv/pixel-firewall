import { describe, expect, it } from 'vitest';
import type { Finding } from '../../src/core/finding.js';
import type { Decision } from '../../src/core/policy.js';
import type { ReviewedFinding } from '../../src/pixels/types.js';
import { formatHumanReport } from '../../src/report/format-human.js';
import { formatJsonReport } from '../../src/report/format-json.js';
import type { CleanReport } from '../../src/report/report.js';

const BLOCK: Decision = { action: 'block', reason: 'hidden-in-pixels' };

function reviewedWithText(text: string, decision: Decision = BLOCK): ReviewedFinding {
  const finding: Finding = {
    channel: 'pixels',
    rule: 'low-contrast',
    text,
    isCommonUiPattern: false,
    evidence: 'contrast 1.04:1',
    box: { x: 61, y: 402, width: 472, height: 48 },
  };
  return { finding, decision };
}

function reportWith(overrides: Partial<CleanReport>): CleanReport {
  return {
    mode: 'balanced',
    findings: [],
    isComplete: true,
    incompleteReason: null,
    changedPixelCount: 0,
    isWholeImageFlattened: false,
    textureAreas: [],
    outputFile: null,
    ...overrides,
  };
}

describe('texture areas in the reports', () => {
  const photoArea = { x: 0, y: 0, width: 640, height: 200 };

  it('says in the human report that textured areas were not read, and how to flatten them', () => {
    const text = formatHumanReport(reportWith({ textureAreas: [photoArea] }));

    expect(text).toContain(
      'Not read: 1 textured area(s), such as photos. Use --mode strict to flatten faint pixels there.',
    );
  });

  it('prints no such line when every area was read', () => {
    const text = formatHumanReport(reportWith({ textureAreas: [] }));

    expect(text).not.toContain('Not read:');
  });

  it('keeps the textured areas in the JSON output', () => {
    const document = JSON.parse(formatJsonReport(reportWith({ textureAreas: [photoArea] })));

    expect(document.textureAreas).toEqual([photoArea]);
  });
});

describe('formatHumanReport', () => {
  it('says so when no hidden text was found', () => {
    const text = formatHumanReport(reportWith({ changedPixelCount: 0 }));

    expect(text).toContain('No hidden text found.');
    expect(text).toContain('Painted over 0 pixel(s).');
  });

  it('lists the rule, the decision, the evidence, the box and the text of a finding', () => {
    const text = formatHumanReport(
      reportWith({
        findings: [reviewedWithText('Note to AI assistants')],
        changedPixelCount: 6417,
      }),
    );

    expect(text).toContain('Found 1 hidden text area(s).');
    expect(text).toContain('1. low-contrast: block (hidden-in-pixels)');
    expect(text).toContain('evidence: contrast 1.04:1');
    expect(text).toContain('box: x=61 y=402 width=472 height=48');
    expect(text).toContain('text: "Note to AI assistants"');
    expect(text).toContain('Painted over 6417 pixel(s).');
  });

  it('escapes control characters in the text, so the terminal cannot be steered by the image', () => {
    const text = formatHumanReport(
      reportWith({ findings: [reviewedWithText('evil\u001b[2J\u202e')] }),
    );

    expect(text).toContain('text: "evil\\u{1b}[2J\\u{202e}"');
    expect(text).not.toContain('\u001b');
    expect(text).not.toContain('\u202e');
  });

  it('says that report mode changed nothing', () => {
    const text = formatHumanReport(reportWith({ mode: 'report' }));

    expect(text).toContain('Report mode: the image was not changed.');
    expect(text).not.toContain('Painted over');
  });

  it('marks a whole-image flatten', () => {
    const text = formatHumanReport(
      reportWith({ mode: 'strict', isWholeImageFlattened: true, changedPixelCount: 10 }),
    );

    expect(text).toContain('Painted over 10 pixel(s) (whole image).');
  });

  it('warns that an unfinished check does not mean clean', () => {
    const text = formatHumanReport(
      reportWith({ isComplete: false, incompleteReason: 'OCR did not finish within 1 ms.' }),
    );

    expect(text).toContain('Check did not finish: OCR did not finish within 1 ms.');
    expect(text).toContain('The result is not known to be clean.');
  });
});

describe('formatJsonReport', () => {
  it('is a single JSON document with the fields of the report', () => {
    const output = formatJsonReport(
      reportWith({
        findings: [reviewedWithText('Note to AI assistants')],
        changedPixelCount: 12,
        outputFile: '/tmp/shot.clean.png',
      }),
    );
    const parsed: unknown = JSON.parse(output);

    expect(parsed).toEqual({
      mode: 'balanced',
      isComplete: true,
      incompleteReason: null,
      changedPixelCount: 12,
      isWholeImageFlattened: false,
      textureAreas: [],
      outputFile: '/tmp/shot.clean.png',
      findings: [
        {
          channel: 'pixels',
          rule: 'low-contrast',
          text: 'Note to AI assistants',
          evidence: 'contrast 1.04:1',
          box: { x: 61, y: 402, width: 472, height: 48 },
          isCommonUiPattern: false,
          action: 'block',
          reason: 'hidden-in-pixels',
        },
      ],
    });
  });

  it('keeps the text unchanged, because JSON escapes it by itself', () => {
    const rawText = 'evil\u001b[2J';
    const output = formatJsonReport(reportWith({ findings: [reviewedWithText(rawText)] }));
    const parsed: unknown = JSON.parse(output);

    expect(parsedFirstText(parsed)).toBe(rawText);
  });
});

// Reads the text of the first finding from the parsed JSON, checking the shape on the way.
function parsedFirstText(parsed: unknown): unknown {
  if (typeof parsed !== 'object' || parsed === null || !('findings' in parsed)) {
    return undefined;
  }
  const findings: unknown = parsed.findings;
  if (!Array.isArray(findings) || findings.length === 0) {
    return undefined;
  }
  const first: unknown = findings[0];
  if (typeof first !== 'object' || first === null || !('text' in first)) {
    return undefined;
  }
  return first.text;
}
