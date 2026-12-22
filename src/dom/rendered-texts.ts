import type { Box } from '../core/finding.js';
import type { PageFacts } from './snapshot.js';

// A text the page renders, in the main document's coordinates. Unlike a finding, it says nothing about
// whether the text is hidden: a faded or clipped text is listed here too. A finding on the same place with
// the same text is what makes it hidden.
export interface RenderedText {
  readonly text: string;
  readonly box: Box;
}

// Lists the rendered texts of one frame. frameOrigin is where the frame's top-left corner sits in the main
// document; the main frame's origin is (0, 0). Pure: it only moves the boxes.
export function renderedTextsOf(
  facts: PageFacts,
  frameOrigin: { readonly x: number; readonly y: number },
): RenderedText[] {
  return facts.texts.map((pageText) => ({
    text: pageText.text,
    box: {
      x: pageText.box.x + frameOrigin.x,
      y: pageText.box.y + frameOrigin.y,
      width: pageText.box.width,
      height: pageText.box.height,
    },
  }));
}
