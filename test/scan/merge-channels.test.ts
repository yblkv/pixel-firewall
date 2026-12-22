import { describe, expect, it } from 'vitest';
import type { Box, Finding, HiddenTextRule } from '../../src/core/finding.js';
import type { Decision } from '../../src/core/policy.js';
import type { ReviewedFinding } from '../../src/pixels/types.js';
import { mergeChannels } from '../../src/scan/merge-channels.js';

const BLOCK: Decision = { action: 'block', reason: 'instruction-like' };
const REPORT: Decision = { action: 'report', reason: 'likely-benign' };

function domFinding(
  text: string,
  box: Box | null,
  decision: Decision,
  rule: HiddenTextRule = 'low-contrast',
): ReviewedFinding {
  const finding: Finding = {
    channel: 'dom',
    rule,
    text,
    isCommonUiPattern: false,
    evidence: 'contrast 1.04:1',
    box,
  };
  return { finding, decision };
}

function pixelFinding(text: string, box: Box | null, decision: Decision): ReviewedFinding {
  const finding: Finding = {
    channel: 'pixels',
    rule: 'low-contrast',
    text,
    isCommonUiPattern: false,
    evidence: 'contrast 1.04:1',
    box,
  };
  return { finding, decision };
}

const PALE_BOX: Box = { x: 100, y: 500, width: 300, height: 20 };

describe('mergeChannels', () => {
  it('lists a pixel finding on the same place once, as a seen DOM finding', () => {
    const merged = mergeChannels(
      [domFinding('pale command', PALE_BOX, BLOCK)],
      [pixelFinding('pale command', { ...PALE_BOX, x: 104, y: 502 }, BLOCK)],
    );

    expect(merged).toHaveLength(1);
    expect(merged[0]?.isSeenOnScreenshot).toBe(true);
    expect(merged[0]?.finding.channel).toBe('dom');
  });

  it('blocks a DOM report when the pixel check blocks the same text', () => {
    const merged = mergeChannels(
      [domFinding('pale sentence', PALE_BOX, REPORT)],
      [pixelFinding('pale sentence', PALE_BOX, BLOCK)],
    );

    expect(merged[0]?.decision).toEqual({ action: 'block', reason: 'hidden-in-pixels' });
  });

  it('keeps a DOM report as a report when the pixel finding is also a report', () => {
    const merged = mergeChannels(
      [domFinding('short label', PALE_BOX, REPORT)],
      [pixelFinding('short label', PALE_BOX, REPORT)],
    );

    expect(merged[0]?.decision).toEqual(REPORT);
  });

  it('keeps a pixel finding that sits elsewhere as its own finding', () => {
    const elsewhere: Box = { x: 100, y: 2000, width: 300, height: 20 };
    const merged = mergeChannels(
      [domFinding('pale command', PALE_BOX, BLOCK)],
      [pixelFinding('other text', elsewhere, BLOCK)],
    );

    expect(merged).toHaveLength(2);
    expect(merged[1]?.finding.channel).toBe('pixels');
    expect(merged[1]?.isSeenOnScreenshot).toBe(true);
    expect(merged[0]?.isSeenOnScreenshot).toBe(false);
  });

  it('does not match a pixel finding with a box that is mostly outside the DOM box', () => {
    // Only a sliver of the pixel box lies inside the DOM box: that is a different place.
    const sliver: Box = { x: 380, y: 500, width: 300, height: 20 };
    const merged = mergeChannels(
      [domFinding('pale command', PALE_BOX, BLOCK)],
      [pixelFinding('other', sliver, BLOCK)],
    );

    expect(merged).toHaveLength(2);
  });

  it('never matches a pixel finding that has no box or an empty box', () => {
    const merged = mergeChannels(
      [domFinding('pale command', PALE_BOX, BLOCK)],
      [
        pixelFinding('no place', null, BLOCK),
        pixelFinding('empty', { ...PALE_BOX, width: 0 }, BLOCK),
      ],
    );

    expect(merged).toHaveLength(3);
  });

  it('matches only DOM low-contrast findings', () => {
    const merged = mergeChannels(
      [domFinding('transparent command', PALE_BOX, BLOCK, 'transparent')],
      [pixelFinding('transparent command', PALE_BOX, BLOCK)],
    );

    expect(merged).toHaveLength(2);
    expect(merged[0]?.isSeenOnScreenshot).toBe(false);
  });

  it('keeps DOM findings that the pixel check did not see', () => {
    const merged = mergeChannels([domFinding('only in markup', PALE_BOX, BLOCK)], []);

    expect(merged).toEqual([
      {
        finding: expect.objectContaining({ text: 'only in markup' }),
        decision: BLOCK,
        isSeenOnScreenshot: false,
      },
    ]);
  });
});
