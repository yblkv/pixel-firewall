import type { RgbColor } from '../color/rgb.js';
import type { Box } from '../core/finding.js';
import type { CollectedAttributeName, PageColor } from './snapshot.js';

// What the rules need to know about one text, measured in Node from the page facts. The rules read
// only these fields, so they can be tested without a browser.
export interface MeasuredText {
  // A line break before the text is written as a leading space, so that words split by <br> do not glue
  // together when findings are merged.
  readonly text: string;
  // Box of the text in CSS pixels of its own frame document.
  readonly box: Box;
  // Index of the nearest block-level ancestor. Findings are merged only inside one block.
  readonly blockIndex: number;
  // Computed font size times zoom and transform scale of the ancestors: what is drawn on screen.
  readonly effectiveFontSizePx: number;
  // Product of the opacity of the text's element and all its ancestors, and of any opacity filters.
  readonly opacity: number;
  // The color text is painted with. Null when it cannot be read, or when the text is painted by
  // background-clip: text.
  readonly textColor: PageColor | null;
  // The opaque color behind the text, starting from the page base (white, or dark for a dark scheme).
  // Null when it is not known: a background image, an SVG text, or a background-clip text. An element
  // that covers the text center is checked later, only for a low-contrast text.
  readonly backgroundColor: RgbColor | null;
  // Share (0..1) of the text box that no clipping ancestor cuts away.
  readonly visibleShare: number;
  // True when the text lies entirely where the user cannot scroll to.
  readonly isOutsideReachableArea: boolean;
  readonly isCommonUiPattern: boolean;
}

// A label-like attribute of an element that is not hidden by visibility. Only its value is checked.
export interface MeasuredAttribute {
  readonly name: CollectedAttributeName;
  readonly value: string;
  readonly box: Box;
  readonly isCommonUiPattern: boolean;
}
