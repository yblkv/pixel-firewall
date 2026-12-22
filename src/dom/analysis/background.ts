import type { RgbColor } from '../../color/rgb.js';
import type { PageElement, PageWindow } from '../snapshot.js';
import type { ElementTree } from './element-tree.js';
import { containsPoint, type Rectangle, rectangleOf } from './geometry.js';
import { cumulativeOpacity } from './opacity.js';

const WHITE_PAGE: RgbColor = { red: 255, green: 255, blue: 255 };
// The background Chrome uses for dark color-scheme pages without an explicit background.
const DARK_PAGE: RgbColor = { red: 18, green: 18, blue: 18 };
// Must match the page side (collector.ts): these elements paint their own box.
const PAINTED_TAG_NAMES = ['img', 'video', 'canvas', 'svg', 'iframe', 'object', 'embed'];

// The base color under everything. A dark scheme is used when the root says "dark", or when it allows
// both schemes ("light dark") and the reader prefers dark.
export function pageBaseColorOf(window: PageWindow): RgbColor {
  const schemes = window.colorScheme.split(/\s+/);
  const usesDark =
    schemes[0] === 'dark' || (schemes.includes('dark') && window.prefersDarkColorScheme);
  return usesDark ? DARK_PAGE : WHITE_PAGE;
}

interface Layer {
  readonly color: RgbColor;
  readonly alpha: number;
}

// The opaque layers behind an element, from the element up to the first opaque one. Layers below an
// opaque layer cannot be seen. Returns null when an image or an unreadable color is in the way.
function opaqueLayersBehind(tree: ElementTree, index: number): Layer[] | null {
  const layers: Layer[] = [];
  for (const current of tree.chainFrom(index)) {
    const element = tree.elementAt(current);
    if (element.hasBackgroundImage || element.backgroundColor === null) {
      return null;
    }
    // A group's opacity also fades its own background.
    const alpha = element.backgroundColor.alpha * cumulativeOpacity(tree, current);
    if (alpha > 0) {
      layers.push({ color: element.backgroundColor, alpha });
    }
    if (alpha >= 1) {
      break;
    }
  }
  return layers;
}

// The opaque color behind the element, composited from the bottom layer up. Null when it is unknown.
// Computed once per element.
export function backgroundBehind(tree: ElementTree, index: number): RgbColor | null {
  const cached = tree.backgroundCache.get(index);
  if (cached !== undefined) {
    return cached;
  }
  const layers = opaqueLayersBehind(tree, index);
  let result: RgbColor | null = null;
  if (layers !== null) {
    let base = pageBaseColorOf(tree.window);
    for (const layer of [...layers].reverse()) {
      base = {
        red: layer.color.red * layer.alpha + base.red * (1 - layer.alpha),
        green: layer.color.green * layer.alpha + base.green * (1 - layer.alpha),
        blue: layer.color.blue * layer.alpha + base.blue * (1 - layer.alpha),
      };
    }
    result = base;
  }
  tree.backgroundCache.set(index, result);
  return result;
}

// Visible elements that paint their own box. A text cannot be judged on top of one of these.
export function paintedIndexesOf(tree: ElementTree): number[] {
  const indexes: number[] = [];
  tree.elements.forEach((element, index) => {
    if (isPaintedElement(element) && !isHiddenByVisibility(element)) {
      indexes.push(index);
    }
  });
  return indexes;
}

function isPaintedElement(element: PageElement): boolean {
  return (
    PAINTED_TAG_NAMES.includes(element.localName) ||
    element.hasBackgroundImage ||
    (element.backgroundColor?.alpha ?? 0) > 0
  );
}

function isHiddenByVisibility(element: PageElement): boolean {
  return element.visibility === 'hidden' || element.visibility === 'collapse';
}

// True when a painted element covers the point and is neither an ancestor nor a descendant of the text's
// element. Such an element may be the real background, so the background is unknown. This is checked
// only for a text that would otherwise be low-contrast, because it needs the whole painted list.
export function isCoveredByOtherPaint(
  tree: ElementTree,
  paintedIndexes: readonly number[],
  textIndex: number,
  point: { x: number; y: number },
): boolean {
  const textChain = tree.chainFrom(textIndex);
  return paintedIndexes.some((paintedIndex) => {
    const painted = tree.elementAt(paintedIndex);
    const rectangle: Rectangle = rectangleOf(painted.box);
    if (!containsPoint(rectangle, point)) {
      return false;
    }
    const isRelated =
      textChain.includes(paintedIndex) || tree.chainFrom(paintedIndex).includes(textIndex);
    return !isRelated;
  });
}
