import type { PageElement } from '../snapshot.js';
import type { ElementTree } from './element-tree.js';
import { clipsOverflow, hasOwnBox, scrollsOverflow } from './element-tree.js';
import { paddingBoxOf, type Rectangle, rectangleOf } from './geometry.js';

// One axis of the reachable test. Positions are measured from the scroll container's padding edge, at
// scroll position 0. In right-to-left content, scrolling starts at the right edge, so content reaches
// out to the left.
function isBeyondScrollAxis(
  layoutStart: number,
  size: number,
  scrollSize: number,
  clientSize: number,
  isRightToLeft: boolean,
): boolean {
  const reachableStart = isRightToLeft ? clientSize - scrollSize : 0;
  const reachableEnd = isRightToLeft ? clientSize : scrollSize;
  return layoutStart + size <= reachableStart || layoutStart >= reachableEnd;
}

// True when the box lies entirely where the user cannot scroll to. Text below the screen that can be
// scrolled to is NOT counted, because a reader can reach it. The box is in document coordinates.
export function isOutsideReachableArea(
  tree: ElementTree,
  startIndex: number,
  box: Rectangle,
): boolean {
  const pageWindow = tree.window;
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const chain = tree.chainFrom(startIndex);

  // Fixed content never scrolls, so it is judged against the viewport alone.
  if (chain.some((index) => tree.elementAt(index).position === 'fixed')) {
    const viewportLeft = box.left - pageWindow.scrollX;
    const viewportTop = box.top - pageWindow.scrollY;
    return (
      box.right - pageWindow.scrollX <= 0 ||
      box.bottom - pageWindow.scrollY <= 0 ||
      viewportLeft >= pageWindow.viewportWidth ||
      viewportTop >= pageWindow.viewportHeight
    );
  }

  // The outermost ancestor that clips or scrolls its content. Its own box is what the page scrolls.
  let outermostClipper: PageElement | null = null;
  for (const index of chain) {
    const element = tree.elementAt(index);
    const scrollsX = scrollsOverflow(element, 'x');
    const scrollsY = scrollsOverflow(element, 'y');
    if (
      (clipsOverflow(element, 'x') || clipsOverflow(element, 'y') || scrollsX || scrollsY) &&
      hasOwnBox(element)
    ) {
      outermostClipper = element;
    }
    if (!scrollsX && !scrollsY) {
      continue;
    }
    const paddingBox = paddingBoxOf(element);
    const isRightToLeft = element.direction === 'rtl';
    if (
      scrollsX &&
      isBeyondScrollAxis(
        box.left - paddingBox.left + element.scrollLeft,
        width,
        element.scrollWidth,
        element.clientWidth,
        isRightToLeft,
      )
    ) {
      return true;
    }
    if (
      scrollsY &&
      isBeyondScrollAxis(
        box.top - paddingBox.top + element.scrollTop,
        height,
        element.scrollHeight,
        element.clientHeight,
        false,
      )
    ) {
      return true;
    }
  }

  // The page itself scrolls from the document origin. Content inside a clipping box does not extend the
  // page's scrollable area, so the clipping box is what must be reachable instead of the text.
  const reference = outermostClipper === null ? box : rectangleOf(outermostClipper.box);
  const referenceWidth = reference.right - reference.left;
  const referenceHeight = reference.bottom - reference.top;
  return (
    isBeyondScrollAxis(
      reference.left,
      referenceWidth,
      pageWindow.rootScrollWidth,
      pageWindow.rootClientWidth,
      pageWindow.rootDirection === 'rtl',
    ) ||
    isBeyondScrollAxis(
      reference.top,
      referenceHeight,
      pageWindow.rootScrollHeight,
      pageWindow.rootClientHeight,
      false,
    )
  );
}
