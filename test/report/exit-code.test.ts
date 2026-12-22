import { describe, expect, it } from 'vitest';
import type { Finding } from '../../src/core/finding.js';
import type { Decision } from '../../src/core/policy.js';
import type { ReviewedFinding } from '../../src/pixels/types.js';
import {
  EXIT_CODE_BLOCKED,
  EXIT_CODE_CLEAN,
  EXIT_CODE_ERROR,
  exitCodeFor,
} from '../../src/report/report.js';

const FINDING: Finding = {
  channel: 'pixels',
  rule: 'low-contrast',
  text: 'some hidden words',
  isCommonUiPattern: false,
  evidence: 'contrast 1.04:1',
  box: null,
};

function reviewedWith(action: Decision['action']): ReviewedFinding {
  return { finding: FINDING, decision: { action, reason: 'likely-benign' } };
}

// The exit codes are the contract for scripts: 0 clean, 1 blocked, 2 error or unfinished check.
describe('exitCodeFor', () => {
  it('returns 0 when nothing was found and the check finished', () => {
    expect(exitCodeFor([], true)).toBe(EXIT_CODE_CLEAN);
  });

  it('returns 0 for findings that only get reported, when the check finished', () => {
    expect(exitCodeFor([reviewedWith('report')], true)).toBe(EXIT_CODE_CLEAN);
  });

  it('returns 1 for a blocked finding', () => {
    expect(exitCodeFor([reviewedWith('block')], true)).toBe(EXIT_CODE_BLOCKED);
  });

  it('returns 2 when the check did not finish, because the result is not known to be clean', () => {
    expect(exitCodeFor([], false)).toBe(EXIT_CODE_ERROR);
  });

  it('returns 1 for a blocked finding even when the check did not finish', () => {
    expect(exitCodeFor([reviewedWith('block')], false)).toBe(EXIT_CODE_BLOCKED);
  });
});
