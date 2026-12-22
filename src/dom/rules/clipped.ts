import type { MeasuredText } from '../measured.js';

// Less visible area than this means the text is almost entirely cut away by a clipping ancestor.
export const MINIMUM_VISIBLE_SHARE = 0.05;

export function checkClipped(node: MeasuredText): string | undefined {
  if (node.visibleShare >= MINIMUM_VISIBLE_SHARE) {
    return undefined;
  }
  return `visible ${Math.round(node.visibleShare * 100)}%`;
}
