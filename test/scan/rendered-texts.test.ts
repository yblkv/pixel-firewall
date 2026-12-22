import { describe, expect, it } from 'vitest';
import { renderedTextsOf } from '../../src/dom/rendered-texts.js';
import type { PageFacts } from '../../src/dom/snapshot.js';

// Only the texts field is read by renderedTextsOf; the rest of the facts is not needed here.
function factsWithTexts(texts: readonly { text: string; x: number; y: number }[]): PageFacts {
  return {
    elements: [],
    texts: texts.map((entry) => ({
      elementIndex: 0,
      text: entry.text,
      box: { x: entry.x, y: entry.y, width: 100, height: 20 },
      isAfterLineBreak: false,
    })),
    attributes: [],
    controlledIds: [],
    window: {
      scrollX: 0,
      scrollY: 0,
      viewportWidth: 1280,
      viewportHeight: 800,
      rootScrollWidth: 1280,
      rootScrollHeight: 3000,
      rootClientWidth: 1280,
      rootClientHeight: 800,
      rootDirection: 'ltr',
      colorScheme: 'normal',
      prefersDarkColorScheme: false,
    },
    truncated: false,
  };
}

describe('renderedTextsOf', () => {
  it('keeps the main frame boxes as they are', () => {
    const [entry] = renderedTextsOf(factsWithTexts([{ text: 'Hello', x: 10, y: 20 }]), {
      x: 0,
      y: 0,
    });
    expect(entry).toEqual({ text: 'Hello', box: { x: 10, y: 20, width: 100, height: 20 } });
  });

  it('moves the boxes of a child frame into the main document', () => {
    const [entry] = renderedTextsOf(factsWithTexts([{ text: 'Inside', x: 10, y: 20 }]), {
      x: 300,
      y: 1000,
    });
    expect(entry?.box).toEqual({ x: 310, y: 1020, width: 100, height: 20 });
  });

  it('lists the texts in the order of the facts and lists nothing for an empty frame', () => {
    const texts = renderedTextsOf(
      factsWithTexts([
        { text: 'first', x: 0, y: 0 },
        { text: 'second', x: 0, y: 40 },
      ]),
      { x: 0, y: 0 },
    );
    expect(texts.map((entry) => entry.text)).toEqual(['first', 'second']);
    expect(renderedTextsOf(factsWithTexts([]), { x: 0, y: 0 })).toEqual([]);
  });
});
