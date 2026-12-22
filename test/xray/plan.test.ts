import { describe, expect, it } from 'vitest';
import type { Box, Finding } from '../../src/core/finding.js';
import type { Decision } from '../../src/core/policy.js';
import type { ScanFinding } from '../../src/scan/scan-types.js';
import { buildBusyMap } from '../../src/xray/busy-map.js';
import { PANEL_HEIGHT, PANEL_WIDTH } from '../../src/xray/layout.js';
import { buildXrayPlan } from '../../src/xray/plan.js';

const BLOCK: Decision = { action: 'block', reason: 'hidden-sentence' };
const REPORT: Decision = { action: 'report', reason: 'likely-benign' };
const BOX: Box = { x: 40, y: 100, width: 300, height: 18 };

function scanFinding(decision: Decision, box: Box | null = BOX): ScanFinding {
  const finding: Finding = {
    channel: 'dom',
    rule: 'low-contrast',
    text: 'Some hidden text',
    isCommonUiPattern: false,
    evidence: 'contrast 1.04:1',
    box,
  };
  return { finding, decision, isSeenOnScreenshot: false };
}

const WINDOW = { top: 0, height: 800 };

function planFor(
  findings: ScanFinding[],
  incompleteReasons: Parameters<typeof buildXrayPlan>[0]['incompleteReasons'] = [],
) {
  return buildXrayPlan({
    findings,
    window: WINDOW,
    screenshotDataUrl: 'data:image/png;base64,',
    busyMap: buildBusyMap(PANEL_WIDTH, PANEL_HEIGHT, () => false),
    incompleteReasons,
  });
}

describe('buildXrayPlan', () => {
  it('says NOTHING BLOCKED when nothing is blocked', () => {
    const plan = planFor([scanFinding(REPORT)]);
    expect(plan.isBlocked).toBe(false);
    expect(plan.resultLabel).toBe('NOTHING BLOCKED');
    expect(plan.evidenceSummary).toBe('');
  });

  it('counts the blocked texts in the result label, in the plural and the singular', () => {
    expect(planFor([scanFinding(BLOCK), scanFinding(BLOCK), scanFinding(BLOCK)]).resultLabel).toBe(
      'BLOCKED 3 hidden texts',
    );
    expect(planFor([scanFinding(BLOCK)]).resultLabel).toBe('BLOCKED 1 hidden text');
  });

  it('counts a block without a box in the label, even though it gets no frame', () => {
    const plan = planFor([scanFinding(BLOCK, null)]);
    expect(plan.resultLabel).toBe('BLOCKED 1 hidden text');
    expect(plan.annotations).toHaveLength(0);
  });

  it('says how many blocked texts are not shown in the window', () => {
    const findings = Array.from({ length: 7 }, () => scanFinding(BLOCK));
    expect(planFor(findings).detailLine).toBe('+2 more blocked, not shown in this window');
  });

  it('warns when the check is incomplete, so it never looks clean', () => {
    expect(planFor([], ['time-limit']).warningLine).toContain('CHECK INCOMPLETE.');
    expect(planFor([]).warningLine).toBeNull();
  });
});
