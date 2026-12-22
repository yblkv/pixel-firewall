import type { Box } from '../core/finding.js';
import type { PolicyMode } from '../core/policy.js';
import type { ReviewedFinding } from '../pixels/types.js';

// Everything the CLI prints about one run. The report functions only format it.
export interface CleanReport {
  readonly mode: PolicyMode;
  readonly findings: readonly ReviewedFinding[];
  readonly isComplete: boolean;
  readonly incompleteReason: string | null;
  readonly changedPixelCount: number;
  readonly isWholeImageFlattened: boolean;
  // Picture areas whose faint content was not read as text. Shown so that nothing is hidden silently.
  readonly textureAreas: readonly Box[];
  // Where the cleaned image was written. Null in 'report' mode, which writes no file.
  readonly outputFile: string | null;
}

// Exit codes of the CLI. A script can branch on them without reading the output.
export const EXIT_CODE_CLEAN = 0;
export const EXIT_CODE_BLOCKED = 1;
// An error, or a check that did not finish. Both mean "not known to be clean".
export const EXIT_CODE_ERROR = 2;

export function exitCodeFor(findings: readonly ReviewedFinding[], isComplete: boolean): number {
  // A finding that is already blocked is the stronger answer, so it wins over an unfinished check.
  if (findings.some((entry) => entry.decision.action === 'block')) {
    return EXIT_CODE_BLOCKED;
  }
  return isComplete ? EXIT_CODE_CLEAN : EXIT_CODE_ERROR;
}
