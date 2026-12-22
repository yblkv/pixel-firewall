import type { ElementTree } from './element-tree.js';

// The linear scale of a 2D transform matrix: the square root of its determinant.
function transformScaleOf(transform: string): number {
  if (transform === 'none') {
    return 1;
  }
  // matrix() holds a, b, c, d, e, f. matrix3d() holds 16 values, and a, b, c, d sit at 0, 1, 4, 5.
  const values = transform
    .slice(transform.indexOf('(') + 1, -1)
    .split(',')
    .map(Number);
  const is3d = values.length === 16;
  const a = values[0] ?? 1;
  const b = values[1] ?? 0;
  const c = values[is3d ? 4 : 2] ?? 0;
  const d = values[is3d ? 5 : 3] ?? 1;
  return Math.sqrt(Math.abs(a * d - b * c));
}

// The individual CSS "scale" property, for example "0.01" or "0.5 2".
function individualScaleOf(scaleValue: string): number {
  if (scaleValue === 'none' || scaleValue === '') {
    return 1;
  }
  const factors = scaleValue.split(' ').map(Number);
  const scaleX = factors[0] ?? 1;
  const scaleY = factors[1] ?? scaleX;
  return Math.sqrt(Math.abs(scaleX * scaleY));
}

// The size the text is drawn at. The computed font-size does not include an ancestor's zoom (checked in
// Chrome), so zoom is multiplied in here. Transforms scale the glyphs on screen, so they count too.
// Computed once per element.
export function effectiveFontSizePx(tree: ElementTree, index: number): number {
  const cached = tree.fontSizeCache.get(index);
  if (cached !== undefined) {
    return cached;
  }
  let size = tree.elementAt(index).fontSizePx;
  for (const current of tree.chainFrom(index)) {
    const element = tree.elementAt(current);
    size *= element.zoom * transformScaleOf(element.transform) * individualScaleOf(element.scale);
  }
  tree.fontSizeCache.set(index, size);
  return size;
}
