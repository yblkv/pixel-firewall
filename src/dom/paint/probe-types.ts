import type { Box } from '../../core/finding.js';

// The data that goes between the analysis and the page probe. The scan and the MCP proxy both use these shapes,
// so both give the same verdicts for the same page.

// Whether the probe may move the page to a text. The scan may: it scrolls to a text, takes its picture and then puts
// the page back where it was. The MCP proxy never moves the page the agent is using.
export type PageReach = 'scroll' | 'no-scroll';

// One text to find in the page: its text and its box in the main document (CSS pixels).
export interface ProbeTarget {
  readonly text: string;
  readonly box: Box;
}

// Texts that are hidden together in one pass. Their boxes do not overlap, so hiding one cannot change the
// picture of another. Each capture box is taken three times (see probe-page.ts).
export interface ProbePass {
  readonly targets: readonly ProbeTarget[];
  readonly captureBoxes: readonly Box[];
}

export interface ProbeRequest {
  readonly reach: PageReach;
  readonly passes: readonly ProbePass[];
  // Pictures of texts that are judged by their color only: SVG text, background-clip text and ::before or ::after text.
  readonly strokeCaptureBoxes: readonly Box[];
  // The text nodes that must still stand in the same place after the pictures were taken.
  readonly placeTargets: readonly ProbeTarget[];
  // The place of a text on the screen, as a share of the screen height from its top (0 to 1). Without it, a text on the
  // screen stays where it is, and a text off the screen is moved to the middle. Only the scan's rechecks set it (see
  // resolve-pending.ts): a fixed bar may cover a text at one place and not at another.
  readonly screenShare?: number;
}

export interface ProbePassResult {
  // One PNG per capture box, as base64 text, in the same order: with the texts, with the texts hidden, and with
  // the texts again.
  readonly beforeImages: readonly string[];
  readonly hiddenImages: readonly string[];
  readonly afterImages: readonly string[];
  // Per target of the pass, in the same order: the boxes of its words in the main document. Null when the text
  // was not found in the page.
  readonly wordBoxes: readonly (readonly Box[] | null)[];
  // Per capture box: false when the page kept moving while the pictures of the box were taken. Such pictures are
  // not used for a verdict.
  readonly isSettled: readonly boolean[];
}

export interface ProbeResult {
  readonly passes: readonly ProbePassResult[];
  readonly strokeImages: readonly string[];
  // Per stroke capture box: false when the page kept moving while its picture was taken.
  readonly strokeIsSettled: readonly boolean[];
  // Per place target, in the same order: true when a text node with the same text is still at the same box.
  readonly placesFound: readonly boolean[];
}
