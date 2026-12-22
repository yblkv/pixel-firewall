import type { RgbColor } from '../../color/rgb.js';
import type { PageElement, PageFacts, PageWindow } from '../snapshot.js';

// Read-only view of the page facts with the parent and child links, plus per-element caches. Values
// that accumulate down the tree (opacity, font scale, background) are computed once per element.
// Indexes are positions in facts.elements.
export class ElementTree {
  readonly elements: readonly PageElement[];
  readonly window: PageWindow;
  readonly opacityCache = new Map<number, number>();
  readonly fontSizeCache = new Map<number, number>();
  // A null value is a real answer ("the background is unknown"), so the cache uses has/get, not ??.
  readonly backgroundCache = new Map<number, RgbColor | null>();
  private readonly childIndexesByParent = new Map<number, number[]>();

  constructor(facts: PageFacts) {
    this.elements = facts.elements;
    this.window = facts.window;
    facts.elements.forEach((element, index) => {
      const siblings = this.childIndexesByParent.get(element.parentIndex);
      if (siblings === undefined) {
        this.childIndexesByParent.set(element.parentIndex, [index]);
      } else {
        siblings.push(index);
      }
    });
  }

  elementAt(index: number): PageElement {
    const element = this.elements[index];
    if (element === undefined) {
      throw new Error(`No element with index ${index} in the page facts`);
    }
    return element;
  }

  // The element itself and then its ancestors, nearest first.
  chainFrom(index: number): number[] {
    const chain: number[] = [];
    for (let current = index; current !== -1; current = this.elementAt(current).parentIndex) {
      chain.push(current);
      // A parent link that loops would never end. Each element appears at most once in a chain.
      if (chain.length > this.elements.length) {
        throw new Error('The parent links of the page facts form a loop');
      }
    }
    return chain;
  }

  // Element children in the flattened tree, among the elements that were sent.
  childrenOf(parentIndex: number): readonly number[] {
    return this.childIndexesByParent.get(parentIndex) ?? [];
  }
}

// Inline boxes and display:contents have no box of their own, so overflow does not clip or scroll them.
export function hasOwnBox(element: PageElement): boolean {
  return element.display !== 'inline' && element.display !== 'contents';
}

// Whether overflow on one axis cuts the content at the padding edge. The root and body are excluded:
// their overflow goes to the viewport and does not clip the page.
export function clipsOverflow(element: PageElement, axis: 'x' | 'y'): boolean {
  if (!hasOwnBox(element) || element.isDocumentRootOrBody) {
    return false;
  }
  const overflow = axis === 'x' ? element.overflowX : element.overflowY;
  return overflow === 'hidden' || overflow === 'clip';
}

// Whether overflow on one axis makes the element a scroll container: the user can scroll to the rest.
export function scrollsOverflow(element: PageElement, axis: 'x' | 'y'): boolean {
  const overflow = axis === 'x' ? element.overflowX : element.overflowY;
  return overflow === 'auto' || overflow === 'scroll';
}
