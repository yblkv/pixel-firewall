import { MINIMUM_VISIBLE_ALPHA } from '../rules/transparent.js';
import type { ElementTree } from './element-tree.js';
import { areaOf, intersect, rectangleOf } from './geometry.js';
import { cumulativeOpacity } from './opacity.js';

// A visible sibling must cover at least this share of the element that fades the text.
const MINIMUM_OVERLAP_SHARE = 0.5;

// The element where the opacity first drops below the visible limit, walking down from the root. It is
// the element that sets the fade, for example a slide with opacity 0 inside a slider track.
function faderOf(tree: ElementTree, startIndex: number): number | undefined {
  const chain = tree.chainFrom(startIndex);
  for (let position = chain.length - 1; position >= 0; position--) {
    const index = chain[position];
    if (index !== undefined && cumulativeOpacity(tree, index) < MINIMUM_VISIBLE_ALPHA) {
      return index;
    }
  }
  return undefined;
}

// Slides in a rotating slider: one slide is visible and the others are faded with opacity 0, all in the
// same place. The text is faded by opacity (not by its own color), and the element that sets the fade has
// a visible sibling with the same tag and at least one class in common, covering at least half of it.
// The class lists may differ, because the active slide usually has an extra class such as "is-active".
// A lone faded sentence without such a sibling is not a slide, so it stays a finding.
export function isFadingSlide(tree: ElementTree, startIndex: number): boolean {
  const text = tree.elementAt(startIndex);
  // A text that is faded by its own color, or whose color is unknown, is not a slide.
  if (text.textFillColor === null || text.textFillColor.alpha < MINIMUM_VISIBLE_ALPHA) {
    return false;
  }
  if (cumulativeOpacity(tree, startIndex) >= MINIMUM_VISIBLE_ALPHA) {
    return false;
  }
  const faderIndex = faderOf(tree, startIndex);
  if (faderIndex === undefined) {
    return false;
  }
  const fader = tree.elementAt(faderIndex);
  // The root has no siblings. A fader without classes has nothing to match on.
  if (fader.parentIndex === -1 || fader.classNames.length === 0) {
    return false;
  }
  const faderRectangle = rectangleOf(fader.box);
  const faderArea = areaOf(faderRectangle);
  if (faderArea === 0) {
    return false;
  }
  return tree.childrenOf(fader.parentIndex).some((siblingIndex) => {
    if (siblingIndex === faderIndex) {
      return false;
    }
    const sibling = tree.elementAt(siblingIndex);
    if (sibling.localName !== fader.localName) {
      return false;
    }
    if (!sibling.classNames.some((name) => fader.classNames.includes(name))) {
      return false;
    }
    if (cumulativeOpacity(tree, siblingIndex) < MINIMUM_VISIBLE_ALPHA) {
      return false;
    }
    const overlap = areaOf(intersect(faderRectangle, rectangleOf(sibling.box)));
    return overlap / faderArea >= MINIMUM_OVERLAP_SHARE;
  });
}
