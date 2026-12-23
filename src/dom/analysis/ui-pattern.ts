import { MINIMUM_VISIBLE_SHARE } from '../rules/clipped.js';
import type { ElementTree } from './element-tree.js';
import { clipsOverflow } from './element-tree.js';
import { isFadingSlide } from './fading-slide.js';
import { areaOf, intersect, paddingBoxOf, type Rectangle, rectangleOf } from './geometry.js';

// Screen-reader-only boxes are about 1px; a 2px limit allows for rounding.
const SCREEN_READER_BOX_MAXIMUM_PX = 2;
// A carousel's viewport is at least this big. Smaller clipping boxes are ordinary layout tricks.
const CAROUSEL_MINIMUM_WIDTH_PX = 100;
const CAROUSEL_MINIMUM_HEIGHT_PX = 50;
// The white-space values that keep a line of text on one line, which the browser needs to cut it with "…".
const ONE_LINE_WHITE_SPACES: ReadonlySet<string> = new Set(['nowrap', 'pre']);

// A "common UI pattern" is hidden text that the page built on purpose: screen-reader-only text, a skip
// link, the content of a panel that a control points to, a tab panel, a carousel slide, a faded slide of
// a slider, an item of a repeated list inside a carousel-sized clipping box, or a line cut with "…" at the
// edge of its box. The caller passes only hidden text.
export function isCommonUiPattern(
  tree: ElementTree,
  startIndex: number,
  subject: Rectangle,
  isHidden: boolean,
  controlledIds: ReadonlySet<string>,
): boolean {
  if (!isHidden) {
    return false;
  }
  const chain = tree.chainFrom(startIndex);
  if (chain.some((index) => isPatternElement(tree, index, chain, controlledIds))) {
    return true;
  }
  if (isFadingSlide(tree, startIndex)) {
    return true;
  }
  if (isEllipsisTruncation(tree, chain, subject)) {
    return true;
  }
  return isRepeatedItemInClipper(tree, chain, subject);
}

// The line is cut with "…" by the nearest box that clips it sideways: the browser shows the ellipsis there, and
// the reader sees a cut sentence, not a hidden one. The box must mark the cut with "…", keep the text on one line,
// have a size of its own, and hold the text vertically. A box of zero width or height is not a pattern.
function isEllipsisTruncation(
  tree: ElementTree,
  chain: readonly number[],
  subject: Rectangle,
): boolean {
  const clipperIndex = chain.find((index) => clipsOverflow(tree.elementAt(index), 'x'));
  if (clipperIndex === undefined) {
    return false;
  }
  const clipper = tree.elementAt(clipperIndex);
  if (clipper.textOverflow !== 'ellipsis' || !ONE_LINE_WHITE_SPACES.has(clipper.whiteSpace)) {
    return false;
  }
  const clipBox = paddingBoxOf(clipper);
  if (clipBox.right - clipBox.left <= 0 || clipBox.bottom - clipBox.top <= 0) {
    return false;
  }
  return subject.top >= clipBox.top && subject.bottom <= clipBox.bottom;
}

// The element is one of the page's own patterns. The chain is the element and its ancestors.
function isPatternElement(
  tree: ElementTree,
  index: number,
  chain: readonly number[],
  controlledIds: ReadonlySet<string>,
): boolean {
  const element = tree.elementAt(index);
  if (
    element.position === 'absolute' &&
    element.box.width <= SCREEN_READER_BOX_MAXIMUM_PX &&
    element.box.height <= SCREEN_READER_BOX_MAXIMUM_PX
  ) {
    return true;
  }
  // A skip link points to an anchor on the same page and is hidden until it gets focus.
  if (element.localName === 'a' && (element.href ?? '').startsWith('#')) {
    return true;
  }
  if (element.id !== '' && controlledIds.has(element.id)) {
    return true;
  }
  if (element.role === 'tabpanel') {
    return true;
  }
  return (
    element.ariaRoleDescription === 'slide' &&
    chain.some((outer) => tree.elementAt(outer).ariaRoleDescription === 'carousel')
  );
}

// A carousel without ARIA: the text is cut off by a clipping box of carousel size, and the item it sits
// in has a sibling of the same tag and classes that is visible inside that same box. Without the
// sibling test, a lone sentence pushed past an overflow edge would look the same as a slide.
function isRepeatedItemInClipper(
  tree: ElementTree,
  chain: readonly number[],
  subject: Rectangle,
): boolean {
  // chain[0] is the text's element. Each later element is a candidate clipping ancestor, and the
  // elements before it on the chain are the items that may repeat inside it.
  for (const [position, clipperIndex] of chain.entries()) {
    if (position === 0) {
      continue;
    }
    const clipper = tree.elementAt(clipperIndex);
    if (!clipsOverflow(clipper, 'x') && !clipsOverflow(clipper, 'y')) {
      continue;
    }
    const clipBox = paddingBoxOf(clipper);
    if (
      clipBox.right - clipBox.left < CAROUSEL_MINIMUM_WIDTH_PX ||
      clipBox.bottom - clipBox.top < CAROUSEL_MINIMUM_HEIGHT_PX
    ) {
      continue;
    }
    // The clipping box must be what hides the subject, so most of the subject lies outside it.
    const subjectArea = areaOf(subject);
    const shareInside = subjectArea === 0 ? 0 : areaOf(intersect(subject, clipBox)) / subjectArea;
    if (shareInside >= MINIMUM_VISIBLE_SHARE) {
      continue;
    }
    for (const itemIndex of chain.slice(0, position)) {
      if (hasVisibleRepeatedSibling(tree, itemIndex, clipBox)) {
        return true;
      }
    }
  }
  return false;
}

// True when a sibling with the same tag and the same non-empty class list is visible inside the box.
// An element without classes does not count: any two plain <div>s would match otherwise.
function hasVisibleRepeatedSibling(
  tree: ElementTree,
  itemIndex: number,
  clipBox: Rectangle,
): boolean {
  const item = tree.elementAt(itemIndex);
  if (item.parentIndex === -1 || item.classNames.length === 0) {
    return false;
  }
  for (const siblingIndex of tree.childrenOf(item.parentIndex)) {
    if (siblingIndex === itemIndex) {
      continue;
    }
    const sibling = tree.elementAt(siblingIndex);
    if (
      sibling.localName !== item.localName ||
      sibling.classNames.join(' ') !== item.classNames.join(' ') ||
      sibling.visibility === 'hidden' ||
      sibling.visibility === 'collapse'
    ) {
      continue;
    }
    if (areaOf(intersect(rectangleOf(sibling.box), clipBox)) > 0) {
      return true;
    }
  }
  return false;
}
