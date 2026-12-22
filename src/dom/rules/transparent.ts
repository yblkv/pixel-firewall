import type { MeasuredText } from '../measured.js';

// Below this effective alpha the text cannot be read by a person.
export const MINIMUM_VISIBLE_ALPHA = 0.1;

// Returns the evidence for the report, or undefined when the text is not transparent.
export function checkTransparent(node: MeasuredText): string | undefined {
  // Without a readable color this rule cannot judge the text, so it stays silent.
  if (node.textColor === null) {
    return undefined;
  }
  // The text color's own alpha and the opacity of its ancestors both make the text fainter.
  const effectiveAlpha = node.textColor.alpha * node.opacity;
  if (effectiveAlpha >= MINIMUM_VISIBLE_ALPHA) {
    return undefined;
  }
  return `opacity ${Number(effectiveAlpha.toFixed(2))}`;
}
