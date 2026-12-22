import type { MeasuredText } from '../measured.js';

// The collector already knows where the user can scroll to, so this rule only reports that fact.
export function checkOffScreen(node: MeasuredText): string | undefined {
  return node.isOutsideReachableArea ? 'outside the reachable area' : undefined;
}
