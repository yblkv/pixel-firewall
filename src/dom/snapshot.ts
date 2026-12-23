import type { RgbColor } from '../color/rgb.js';
import type { Box } from '../core/finding.js';

// Everything here crosses from the page to Node, so every field must be plain serializable data.
// The page only reads facts: it does not decide anything. Decisions are made in Node by the analysis
// modules and by the rules.

// A color read from the page: channels 0..255 and alpha 0..1.
export interface PageColor extends RgbColor {
  readonly alpha: number;
}

// One element of the rendered tree. Only the elements that the analysis needs are sent, and their
// ancestors are always sent too, so every parentIndex points to an element in the same list.
export interface PageElement {
  // Index of the parent in the flattened tree (a slotted element sits under its <slot>), or -1 for
  // the root element.
  readonly parentIndex: number;
  readonly localName: string;
  // True for HTML elements. Their padding box is the border box without the borders.
  readonly isHtml: boolean;
  readonly isSvg: boolean;
  // html and body pass their overflow on to the viewport, so they do not clip the page content.
  readonly isDocumentRootOrBody: boolean;
  readonly id: string;
  readonly role: string | null;
  readonly ariaRoleDescription: string | null;
  readonly href: string | null;
  // Class names sorted, so that two elements with the same classes compare equal.
  readonly classNames: readonly string[];
  readonly display: string;
  readonly visibility: string;
  readonly position: string;
  readonly overflowX: string;
  readonly overflowY: string;
  // How a cut line of text is marked at the edge of its box: 'ellipsis' shows "…", 'clip' shows nothing.
  readonly textOverflow: string;
  // Whether the text may wrap onto a new line: 'nowrap' and 'pre' do not.
  readonly whiteSpace: string;
  readonly direction: string;
  readonly transform: string;
  readonly perspective: string;
  readonly filter: string;
  // A mask, a blend mode and a backdrop filter change what is painted under the element. A text under them is
  // judged by its screenshot (see analyze-frame.ts), because the page style cannot tell what the reader sees.
  readonly maskImage: string;
  readonly mixBlendMode: string;
  readonly backdropFilter: string;
  readonly contain: string;
  readonly willChange: string;
  readonly clip: string;
  readonly clipPath: string;
  readonly opacity: number;
  readonly zoom: number;
  readonly scale: string;
  readonly fontSizePx: number;
  // The background color as RGBA. Null when the browser's color could not be read.
  readonly backgroundColor: PageColor | null;
  // True when a background image paints a large area. A small no-repeat icon does not count (see collector.ts).
  readonly hasBackgroundImage: boolean;
  readonly isBackgroundClippedToText: boolean;
  // The color text is painted with (-webkit-text-fill-color), as RGBA. Null when it cannot be read.
  readonly textFillColor: PageColor | null;
  // Border box in CSS pixels of the document (not of the viewport).
  readonly box: Box;
  readonly clientLeft: number;
  readonly clientTop: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly scrollWidth: number;
  readonly scrollHeight: number;
}

// A non-blank text node that has line boxes and whose parent is not hidden by visibility. Texts that
// are not rendered at all are not sent.
export interface PageText {
  readonly elementIndex: number;
  readonly text: string;
  // Box of the text in document coordinates (union of its line boxes).
  readonly box: Box;
  // True when a <br> comes right before this text. Such text gets a leading space, so words split by a
  // line break do not glue together when findings are merged.
  readonly isAfterLineBreak: boolean;
}

// The labels and descriptions that a reader gets from an element. Each one is checked for commands.
export type CollectedAttributeName =
  | 'aria-label'
  | 'aria-labelledby'
  | 'aria-description'
  | 'aria-describedby'
  | 'aria-roledescription'
  | 'aria-valuetext'
  | 'alt'
  | 'title'
  | 'placeholder'
  | 'svg-title'
  | 'svg-description'
  | 'option-text'
  | 'button-value';

// A label-like attribute of a visible element. Only its value is checked for commands.
export interface PageAttribute {
  readonly elementIndex: number;
  readonly name: CollectedAttributeName;
  readonly value: string;
}

// Facts about the frame's window and root element.
export interface PageWindow {
  readonly scrollX: number;
  readonly scrollY: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly rootScrollWidth: number;
  readonly rootScrollHeight: number;
  readonly rootClientWidth: number;
  readonly rootClientHeight: number;
  readonly rootDirection: string;
  // The computed color-scheme of the root (for example "normal", "dark" or "light dark").
  readonly colorScheme: string;
  readonly prefersDarkColorScheme: boolean;
}

export interface PageFacts {
  readonly elements: readonly PageElement[];
  readonly texts: readonly PageText[];
  readonly attributes: readonly PageAttribute[];
  // Ids that some control points to with aria-controls. Their content is a panel.
  readonly controlledIds: readonly string[];
  readonly window: PageWindow;
  // True when something was cut: too many text nodes, or a text or attribute longer than the limit.
  readonly truncated: boolean;
}
