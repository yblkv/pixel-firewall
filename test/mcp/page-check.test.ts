import { describe, expect, it } from 'vitest';
import { CheckFailure } from '../../src/mcp/check-failure.js';
import { collectedFramesOf } from '../../src/mcp/page-check.js';
import { collectedWithHiddenPhrase, runCodeResultText } from './page-results.js';

function resultWith(value: unknown) {
  return { content: [{ type: 'text' as const, text: runCodeResultText(value) }] };
}

describe('collectedFramesOf', () => {
  it('reads a well-formed collection answer', () => {
    const collected = collectedWithHiddenPhrase();

    expect(collectedFramesOf(resultWith(collected))).toEqual(collected);
  });

  it('refuses a unit whose facts are missing, because the analysis would read nothing of it', () => {
    const malformed = {
      units: [{ frameId: 'main', url: 'file:///x', origin: { x: 0, y: 0 } }],
      skippedFrames: [],
    };

    expect(() => collectedFramesOf(resultWith(malformed))).toThrow(CheckFailure);
  });

  it('refuses a skipped frame without its reason', () => {
    const malformed = { units: [], skippedFrames: [{ url: 'https://ads.example' }] };

    expect(() => collectedFramesOf(resultWith(malformed))).toThrow(CheckFailure);
  });
});
