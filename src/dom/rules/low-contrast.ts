import { contrastRatio } from '../../color/contrast.js';
import { compositeOver } from '../../color/rgb.js';
import { isIndistinguishable } from '../../color/visibility.js';
import type { MeasuredText } from '../measured.js';

// Compares the color the user actually sees (text blended with its own opacity over the background)
// with the background. Without a known background the rule stays silent.
export function checkLowContrast(node: MeasuredText): string | undefined {
  if (node.textColor === null || node.backgroundColor === null) {
    return undefined;
  }
  const renderedText = compositeOver(
    node.textColor,
    node.textColor.alpha * node.opacity,
    node.backgroundColor,
  );
  if (!isIndistinguishable(renderedText, node.backgroundColor)) {
    return undefined;
  }
  return `contrast ${contrastRatio(renderedText, node.backgroundColor).toFixed(2)}:1`;
}
