import { normalizeText } from './normalize.js';
import { INSTRUCTION_RULES } from './rules.js';

// One strong rule (weight 3) is enough on its own. Weaker rules add up: two weight-2 rules (4) pass,
// and so do a weight-2 and a weight-1 rule (3). Two weight-1 rules (1+1 = 2) do not pass.
export const INSTRUCTION_SCORE_THRESHOLD = 3;

export function scoreInstruction(text: string): { score: number; matchedRules: readonly string[] } {
  const normalizedText = normalizeText(text);
  let score = 0;
  const matchedRules: string[] = [];

  // Each rule counts once, however many times it matches, so repeated phrases do not inflate the score.
  for (const rule of INSTRUCTION_RULES) {
    if (rule.pattern.test(normalizedText)) {
      score += rule.weight;
      matchedRules.push(rule.id);
    }
  }

  return { score, matchedRules };
}

export function isInstructionLike(text: string): boolean {
  return scoreInstruction(text).score >= INSTRUCTION_SCORE_THRESHOLD;
}
