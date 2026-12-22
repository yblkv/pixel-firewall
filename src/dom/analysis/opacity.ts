import type { ElementTree } from './element-tree.js';

// Reads the opacity() functions inside a CSS filter, for example "opacity(0.5)" or
// "blur(2px) opacity(50%)". Several of them multiply, the same way nested opacity does.
export function filterOpacityOf(filter: string): number {
  let product = 1;
  for (const match of filter.matchAll(/opacity\(\s*([\d.]+%?)\s*\)/g)) {
    const token = match[1] ?? '';
    product *= token.endsWith('%') ? Number.parseFloat(token) / 100 : Number.parseFloat(token);
  }
  return product;
}

// Opacity multiplies down the tree: a child of a 50% element is at most 50% visible. An opacity filter
// does the same thing, so it is multiplied in too.
export function cumulativeOpacity(tree: ElementTree, index: number): number {
  const cached = tree.opacityCache.get(index);
  if (cached !== undefined) {
    return cached;
  }
  const element = tree.elementAt(index);
  const ownOpacity = element.opacity * filterOpacityOf(element.filter);
  const parentOpacity =
    element.parentIndex === -1 ? 1 : cumulativeOpacity(tree, element.parentIndex);
  const product = ownOpacity * parentOpacity;
  tree.opacityCache.set(index, product);
  return product;
}
