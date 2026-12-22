import type { Box } from '../../core/finding.js';
import type { PageElement } from '../snapshot.js';

// A rectangle with its edges, which is easier to intersect than x, y, width and height.
export interface Rectangle {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function rectangleOf(box: Box): Rectangle {
  return { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height };
}

export function intersect(first: Rectangle, second: Rectangle): Rectangle {
  return {
    left: Math.max(first.left, second.left),
    top: Math.max(first.top, second.top),
    right: Math.min(first.right, second.right),
    bottom: Math.min(first.bottom, second.bottom),
  };
}

export function areaOf(rectangle: Rectangle): number {
  return (
    Math.max(0, rectangle.right - rectangle.left) * Math.max(0, rectangle.bottom - rectangle.top)
  );
}

export function containsPoint(rectangle: Rectangle, point: { x: number; y: number }): boolean {
  return (
    point.x >= rectangle.left &&
    point.x < rectangle.right &&
    point.y >= rectangle.top &&
    point.y < rectangle.bottom
  );
}

// The padding box is what an overflow clip keeps: the border box without the borders. Only HTML
// elements have client sizes that describe it; other elements use their border box.
export function paddingBoxOf(element: PageElement): Rectangle {
  if (!element.isHtml) {
    return rectangleOf(element.box);
  }
  const left = element.box.x + element.clientLeft;
  const top = element.box.y + element.clientTop;
  return { left, top, right: left + element.clientWidth, bottom: top + element.clientHeight };
}
