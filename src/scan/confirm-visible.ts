import type { Box } from '../core/finding.js';
import type { RenderedText } from '../dom/rendered-texts.js';
import { boxesOverlap } from './box-overlap.js';

// What the second scan saw after the page was scrolled: the findings that are still there and the rendered
// texts. Findings of any rule count, because a text that another rule still flags is still hidden.
export interface RescanSnapshot {
  readonly findings: readonly { readonly text: string; readonly box: Box | null }[];
  readonly renderedTexts: readonly RenderedText[];
  // Places where a text could not be judged by its picture (it moved, or the picture failed). Nothing is confirmed
  // over them: the scan cannot tell what the reader sees there.
  readonly unverifiedBoxes: readonly Box[];
}

// The part of the viewport the page showed at the stop.
export interface ShownWindow {
  readonly scrollY: number;
  readonly viewportHeight: number;
}

// Whitespace is collapsed, the same way the crawl groups texts, so a text that wraps differently still matches.
function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// True when the box lies completely inside the part of the page that was on screen.
function isInside(box: Box, window: ShownWindow): boolean {
  return box.y >= window.scrollY && box.y + box.height <= window.scrollY + window.viewportHeight;
}

// True when one text contains the other, so a finding that merged a few words still matches the text
// it was merged from.
function isRelatedText(first: string, second: string): boolean {
  return first.includes(second) || second.includes(first);
}

// Confirms that an item's text is seen on the screen at this stop. Both must hold:
//  - no scan finding still covers the place with the same text (any rule), and
//  - the text is rendered on the screen at the place.
// A text that was removed or changed while the page was scrolled fails the second condition, so it stays
// blocked. Not being reported is not enough: that is what a page that changes its text would exploit.
export function isConfirmedVisible(
  item: { readonly text: string; readonly box: Box },
  rescan: RescanSnapshot,
  window: ShownWindow,
): boolean {
  const itemText = normalizeText(item.text);
  if (itemText === '') {
    return false;
  }
  if (rescan.unverifiedBoxes.some((unverified) => boxesOverlap(unverified, item.box))) {
    return false;
  }
  const isStillFlagged = rescan.findings.some(
    (finding) =>
      finding.box !== null &&
      boxesOverlap(finding.box, item.box) &&
      isRelatedText(normalizeText(finding.text), itemText),
  );
  if (isStillFlagged) {
    return false;
  }
  const renderedAtPlace = rescan.renderedTexts.filter(
    (visible) => isInside(visible.box, window) && boxesOverlap(visible.box, item.box),
  );
  const renderedText = normalizeText(renderedAtPlace.map((visible) => visible.text).join(' '));
  return renderedAtPlace.length > 0 && renderedText.includes(itemText);
}
