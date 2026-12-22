import { describe, expect, it } from 'vitest';
import {
  FRAME_WITHHELD_MARKER,
  isSnapshotText,
  withholdFrameContents,
} from '../../src/mcp/withhold-frames.js';

const SNAPSHOT_WITH_FRAME = [
  '- generic [ref=e1]:',
  '  - paragraph [ref=e2]: "Visible above the frame"',
  '  - iframe [ref=e3]:',
  '    - paragraph [ref=f1e2]: "Inside the frame: hidden words"',
  '    - button [ref=f1e3]: Buy',
  '  - paragraph [ref=e4]: "Visible below the frame"',
].join('\n');

describe('withholdFrameContents', () => {
  it('replaces the content of an iframe with one marker and keeps the rest', () => {
    const result = withholdFrameContents(SNAPSHOT_WITH_FRAME);

    expect(result.withheldCount).toBe(1);
    expect(result.text).not.toContain('Inside the frame');
    expect(result.text).not.toContain('f1e3');
    expect(result.text).toContain(`    - text: ${FRAME_WITHHELD_MARKER}`);
    expect(result.text).toContain('"Visible above the frame"');
    expect(result.text).toContain('"Visible below the frame"');
  });

  it('changes nothing when the snapshot has no frame', () => {
    const plain = '- generic [ref=e1]:\n  - paragraph [ref=e2]: "No frames here"';

    expect(withholdFrameContents(plain)).toEqual({ text: plain, withheldCount: 0 });
  });
});

describe('isSnapshotText', () => {
  it('recognizes a snapshot by its refs and not an ordinary text', () => {
    expect(isSnapshotText(SNAPSHOT_WITH_FRAME)).toBe(true);
    expect(isSnapshotText('### Result\n"plain text"')).toBe(false);
  });
});
