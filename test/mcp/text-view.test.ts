import { describe, expect, it } from 'vitest';
import { findPhrase, viewOfText } from '../../src/mcp/text-view.js';

describe('viewOfText', () => {
  it('reads the quoted value of a node as text with the YAML escapes decoded', () => {
    const view = viewOfText('  - paragraph [ref=e1]: "say \\"hi\\" \\u0041"');

    expect(view.text).toContain('say "hi" a');
  });

  it('finds a phrase and gives the range that the phrase covers in the view', () => {
    const view = viewOfText('  - paragraph [ref=e1]: "Buy NOW  please"');

    const ranges = findPhrase(view, 'buy now please');

    expect(ranges).toHaveLength(1);
  });
});
