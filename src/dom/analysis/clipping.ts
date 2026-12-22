import type { PageElement } from '../snapshot.js';
import type { ElementTree } from './element-tree.js';
import { clipsOverflow } from './element-tree.js';
import { areaOf, intersect, paddingBoxOf, type Rectangle, rectangleOf } from './geometry.js';

type ContainingKind = 'absolute' | 'fixed';

// A length such as "10px" or "50%". A percentage is taken from the basis (box width or height).
function toPixels(token: string, basis: number): number {
  const number = Number.parseFloat(token);
  return token.endsWith('%') ? (number / 100) * basis : number;
}

// The area left after clip-path, when it is an inset(), a zero-radius circle or ellipse, or a
// zero-area polygon. Other shapes are not guessed at: they return null and are ignored.
function clipPathRectangle(clipPath: string, box: Rectangle): Rectangle | null {
  const openingIndex = clipPath.indexOf('(');
  const shapeName = clipPath.slice(0, openingIndex);
  const argumentsText = clipPath.slice(openingIndex + 1, clipPath.lastIndexOf(')'));
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const emptyAtOrigin: Rectangle = {
    left: box.left,
    top: box.top,
    right: box.left,
    bottom: box.top,
  };

  if (shapeName === 'inset') {
    // inset() takes 1 to 4 values in CSS order: top, right, bottom, left. "round" is ignored.
    const tokens = (argumentsText.split(' round ')[0] ?? '').trim().split(/\s+/);
    const topToken = tokens[0];
    if (topToken === undefined) {
      return null;
    }
    const topInset = toPixels(topToken, height);
    const rightInset = toPixels(tokens[1] ?? topToken, width);
    const bottomInset = toPixels(tokens[2] ?? topToken, height);
    const leftInset = toPixels(tokens[3] ?? tokens[1] ?? topToken, width);
    if ([topInset, rightInset, bottomInset, leftInset].some(Number.isNaN)) {
      return null;
    }
    return {
      left: box.left + leftInset,
      top: box.top + topInset,
      right: box.right - rightInset,
      bottom: box.bottom - bottomInset,
    };
  }

  if (shapeName === 'circle' || shapeName === 'ellipse') {
    const radii = (argumentsText.split(' at ')[0] ?? '').trim().split(/\s+/).map(Number.parseFloat);
    if (radii.some(Number.isNaN)) {
      return null;
    }
    // A zero radius leaves no area at all.
    return radii.some((radius) => radius === 0) ? emptyAtOrigin : null;
  }

  if (shapeName === 'polygon') {
    // Each point is "x y". A leading fill rule such as "evenodd" is dropped by keeping the last two tokens.
    const points = argumentsText.split(',').map((point) => {
      const parts = point.trim().split(/\s+/).slice(-2);
      return { x: toPixels(parts[0] ?? '', width), y: toPixels(parts[1] ?? '', height) };
    });
    if (points.some((point) => Number.isNaN(point.x) || Number.isNaN(point.y))) {
      return null;
    }
    // Shoelace formula: twice the signed area of the polygon.
    let doubleArea = 0;
    points.forEach((point, index) => {
      const next = points[(index + 1) % points.length] ?? point;
      doubleArea += point.x * next.y - next.x * point.y;
    });
    return doubleArea === 0 ? emptyAtOrigin : null;
  }

  return null;
}

// The old clip: rect(top, right, bottom, left) on absolute or fixed elements, measured from the border
// box. "auto" means the matching edge of the box. Screen-reader-only text often uses it.
function legacyClipRectangle(clip: string, box: Rectangle): Rectangle | null {
  if (!clip.startsWith('rect(')) {
    return null;
  }
  const [topToken, rightToken, bottomToken, leftToken] = clip
    .slice('rect('.length, -1)
    .split(',')
    .map((token) => token.trim());
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const offsets = [
    topToken === 'auto' || topToken === undefined ? 0 : Number.parseFloat(topToken),
    rightToken === 'auto' || rightToken === undefined ? width : Number.parseFloat(rightToken),
    bottomToken === 'auto' || bottomToken === undefined ? height : Number.parseFloat(bottomToken),
    leftToken === 'auto' || leftToken === undefined ? 0 : Number.parseFloat(leftToken),
  ];
  if (offsets.some(Number.isNaN)) {
    return null;
  }
  const [topOffset = 0, rightOffset = 0, bottomOffset = 0, leftOffset = 0] = offsets;
  return {
    left: box.left + leftOffset,
    top: box.top + topOffset,
    right: box.left + rightOffset,
    bottom: box.top + bottomOffset,
  };
}

// Whether an element with this style is the containing block of an absolute or fixed descendant.
// Ancestors that are not the containing block do not clip such a descendant.
function isContainingBlockFor(element: PageElement, kind: ContainingKind): boolean {
  const createsContainingBlock =
    element.transform !== 'none' ||
    element.perspective !== 'none' ||
    element.filter !== 'none' ||
    /paint|layout|strict|content/.test(element.contain) ||
    /transform|perspective|filter/.test(element.willChange);
  if (createsContainingBlock) {
    return true;
  }
  return kind === 'absolute' && element.position !== 'static';
}

// Share (0..1) of the subject box that no clipping ancestor cuts away. Scroll containers do not count
// here, because the user can scroll to the cut-away part. clip-path also cuts absolute descendants.
export function visibleShareOf(tree: ElementTree, startIndex: number, subject: Rectangle): number {
  const subjectArea = areaOf(subject);
  if (subjectArea === 0) {
    return 0;
  }
  let visible = subject;
  let pending: ContainingKind | null = null;
  for (const index of tree.chainFrom(startIndex)) {
    const element = tree.elementAt(index);
    const borderBox = rectangleOf(element.box);
    if (element.clipPath !== 'none') {
      const shape = clipPathRectangle(element.clipPath, borderBox);
      if (shape !== null) {
        visible = intersect(visible, shape);
      }
    }
    // An absolute or fixed descendant escapes the overflow of every ancestor below its containing block.
    // Those ancestors are skipped until the containing block is reached.
    if (pending !== null) {
      if (!isContainingBlockFor(element, pending)) {
        continue;
      }
      pending = null;
    }
    const clipsX = clipsOverflow(element, 'x');
    const clipsY = clipsOverflow(element, 'y');
    if (clipsX || clipsY) {
      const paddingBox = paddingBoxOf(element);
      visible = intersect(visible, {
        left: clipsX ? paddingBox.left : -Infinity,
        top: clipsY ? paddingBox.top : -Infinity,
        right: clipsX ? paddingBox.right : Infinity,
        bottom: clipsY ? paddingBox.bottom : Infinity,
      });
    }
    if (element.position === 'absolute' || element.position === 'fixed') {
      const legacyClip = legacyClipRectangle(element.clip, borderBox);
      if (legacyClip !== null) {
        visible = intersect(visible, legacyClip);
      }
      pending = element.position === 'fixed' ? 'fixed' : 'absolute';
    }
  }
  return areaOf(visible) / subjectArea;
}
