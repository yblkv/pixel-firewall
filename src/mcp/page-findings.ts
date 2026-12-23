import type { HiddenTextRule } from '../core/finding.js';
import { decide, type PolicyMode } from '../core/policy.js';
import type { DomScanResult, SkippedFrame } from '../dom/scan-dom.js';
import { visibleSentencesOf } from './unseen-commands.js';

// What the check of one page found, in the form the proxy needs: the texts to cut out of the responses,
// and the frames that could not be read. The text itself is never shown to the agent.
export interface PageFindings {
  readonly blockedPhrases: readonly string[];
  // The rule of each blocked finding, for the note to the agent.
  readonly blockedRules: readonly HiddenTextRule[];
  readonly skippedFrames: readonly SkippedFrame[];
  // The sentences a person can see on the page. A piece of a response that reads as a command and is not one of
  // these sentences is cut too (see unseen-commands.ts). Only the sentences are kept, not the whole page text.
  readonly visibleSentences: readonly string[];
  // Texts that could not be checked against the picture (they kept moving, or they are far down a long page). They are
  // not cut; the note to the agent says how many there are.
  readonly movingTextCount: number;
}

// Only the findings the policy blocks are cut. In 'report' mode nothing is blocked, so nothing is cut.
// Invisible characters are not phrases: they are removed from every response anyway.
export function pageFindingsOf(scan: DomScanResult, mode: PolicyMode): PageFindings {
  const blockedFindings = scan.findings.filter(
    (finding) => decide(finding, mode).action === 'block',
  );
  return {
    blockedPhrases: blockedFindings
      .filter((finding) => finding.rule !== 'invisible-unicode')
      .map((finding) => finding.text),
    blockedRules: blockedFindings.map((finding) => finding.rule),
    skippedFrames: scan.skippedFrames,
    visibleSentences: visibleSentencesOf(scan.visibleTexts),
    movingTextCount: scan.movingTextCount,
  };
}
