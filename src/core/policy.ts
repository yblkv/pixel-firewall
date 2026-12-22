import { isInstructionLike } from '../injection/score.js';
import type { Finding } from './finding.js';
import { countWords } from './words.js';

export const POLICY_MODES = ['balanced', 'strict', 'report'] as const;

export type PolicyMode = (typeof POLICY_MODES)[number];

export type DecisionReason =
  | 'report-only-mode'
  | 'strict-mode'
  | 'hidden-in-pixels'
  | 'invisible-unicode'
  | 'instruction-like'
  | 'hidden-sentence'
  | 'likely-benign';

export type Decision = { action: 'block' | 'report'; reason: DecisionReason };

// A hidden text of this many words or more reads like a real message, not a stray label.
export const MINIMUM_SENTENCE_WORDS = 5;

function block(reason: DecisionReason): Decision {
  return { action: 'block', reason };
}

function report(reason: DecisionReason): Decision {
  return { action: 'report', reason };
}

// The order of the checks is the policy. The first matching check decides the outcome.
export function decide(finding: Finding, mode: PolicyMode): Decision {
  if (mode === 'report') {
    return report('report-only-mode');
  }
  if (mode === 'strict') {
    return block('strict-mode');
  }

  // 'balanced' from here on. 'pixels' means the text was found on the screenshot itself. It may also be
  // in the markup, but nearly invisible text in an image has no honest purpose such as a screen-reader
  // label, so it is always blocked.
  if (finding.channel === 'pixels') {
    return block('hidden-in-pixels');
  }
  if (finding.rule === 'invisible-unicode') {
    return block('invisible-unicode');
  }
  // Checked before the accessibility exception: a screen-reader label that holds a command is
  // still a command.
  if (isInstructionLike(finding.text)) {
    return block('instruction-like');
  }
  // Long hidden sentences are hidden content in disguise, unless they are a normal accessibility
  // pattern (for example a screen-reader-only description).
  if (!finding.isAccessibilityPattern && countWords(finding.text) >= MINIMUM_SENTENCE_WORDS) {
    return block('hidden-sentence');
  }
  return report('likely-benign');
}
