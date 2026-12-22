import type { DecisionReason } from '../core/policy.js';
import type { ReviewedFinding } from '../pixels/types.js';
import { INCOMPLETE_REASON_TEXT } from '../scan/incomplete-reason-text.js';
import type { IncompleteReason } from '../scan/scan-types.js';
import type { BusyMap } from './busy-map.js';
import type { Annotation } from './layout.js';
import {
  evidenceSummaryOf,
  layoutAnnotations,
  PANEL_HEIGHT,
  PANEL_SCALE,
  PANEL_WIDTH,
} from './layout.js';
import type { WindowChoice } from './window.js';

// The stage is one picture: a header with the two titles, two panels, and a compact footer with the
// verdict. The footer is short on purpose, so most of the picture is the page itself.
const HEADER_HEIGHT = 48;
const FOOTER_HEIGHT = 64;

// Sizes of the picture in pixels. The page that draws the X-ray reads them from the plan, so the
// drawing code never has its own copy of the numbers.
export interface XrayLayout {
  readonly width: number;
  readonly height: number;
  readonly headerHeight: number;
  readonly panelWidth: number;
  readonly panelHeight: number;
  // Height of the page window picture inside the panels, at the panel scale.
  readonly screenshotHeight: number;
}

// Everything the X-ray page needs. It holds plain values only: the page never receives HTML.
export interface XrayPlan {
  readonly layout: XrayLayout;
  readonly screenshotDataUrl: string;
  readonly annotations: readonly Annotation[];
  readonly isBlocked: boolean;
  // "BLOCKED 3 hidden texts" in red, or "NOTHING BLOCKED" in a calm colour. It is shown when the scan
  // beam has reached the bottom, so it never appears before the check is done.
  readonly resultLabel: string;
  // Distinct evidence of all blocked findings, for example "contrast 1.04:1 · opacity 0 · off-screen".
  readonly evidenceSummary: string;
  // "+3 more blocked, not shown in this window", or an empty string.
  readonly detailLine: string;
  // Shown when the check did not finish, so an unfinished check never looks clean. Null otherwise.
  readonly warningLine: string | null;
}

export interface XrayPlanInput {
  readonly findings: readonly ReviewedFinding[];
  readonly window: WindowChoice;
  readonly screenshotDataUrl: string;
  // Where the picture shows visible content, so that frames are placed on empty parts of it.
  readonly busyMap: BusyMap;
  readonly incompleteReasons: readonly IncompleteReason[];
}

// The most important block comes first on the picture. An instruction is the worst thing a page can
// hide, so it leads; the rest follow in this order.
const BLOCK_REASON_ORDER: readonly DecisionReason[] = [
  'instruction-like',
  'invisible-unicode',
  'hidden-in-pixels',
  'hidden-sentence',
  'strict-mode',
];

function importanceOf(reason: DecisionReason): number {
  const position = BLOCK_REASON_ORDER.indexOf(reason);
  return position === -1 ? BLOCK_REASON_ORDER.length : position;
}

function resultLabelOf(blockedCount: number): string {
  if (blockedCount === 0) {
    return 'NOTHING BLOCKED';
  }
  return `BLOCKED ${blockedCount} hidden ${blockedCount === 1 ? 'text' : 'texts'}`;
}

export function buildXrayPlan(input: XrayPlanInput): XrayPlan {
  // The sort is stable, so findings with the same importance keep the order of the scan.
  const blockedFindings = input.findings
    .filter((entry) => entry.decision.action === 'block')
    .sort(
      (first, second) => importanceOf(first.decision.reason) - importanceOf(second.decision.reason),
    );
  const annotations = layoutAnnotations(
    blockedFindings.map((entry) => entry.finding),
    input.window,
    input.busyMap,
  );
  const notShownCount = blockedFindings.length - annotations.length;

  return {
    layout: {
      width: PANEL_WIDTH * 2,
      height: HEADER_HEIGHT + PANEL_HEIGHT + FOOTER_HEIGHT,
      headerHeight: HEADER_HEIGHT,
      panelWidth: PANEL_WIDTH,
      panelHeight: PANEL_HEIGHT,
      screenshotHeight: input.window.height * PANEL_SCALE,
    },
    screenshotDataUrl: input.screenshotDataUrl,
    annotations,
    isBlocked: blockedFindings.length > 0,
    resultLabel: resultLabelOf(blockedFindings.length),
    evidenceSummary: evidenceSummaryOf(blockedFindings.map((entry) => entry.finding)),
    detailLine: notShownCount > 0 ? `+${notShownCount} more blocked, not shown in this window` : '',
    warningLine:
      input.incompleteReasons.length === 0
        ? null
        : `CHECK INCOMPLETE. ${input.incompleteReasons.map((reason) => INCOMPLETE_REASON_TEXT[reason]).join(' ')}`,
  };
}
