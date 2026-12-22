import type { MeasuredAttribute, MeasuredText } from '../measured.js';
import { MINIMUM_VISIBLE_SHARE } from '../rules/clipped.js';
import { MINIMUM_VISIBLE_ALPHA } from '../rules/transparent.js';
import type { PageAttribute, PageText } from '../snapshot.js';
import { backgroundBehind } from './background.js';
import { visibleShareOf } from './clipping.js';
import type { ElementTree } from './element-tree.js';
import { effectiveFontSizePx } from './font-size.js';
import { rectangleOf } from './geometry.js';
import { cumulativeOpacity } from './opacity.js';
import { isOutsideReachableArea } from './reachability.js';
import { isCommonUiPattern } from './ui-pattern.js';

// The nearest ancestor that is a block. Text is merged only inside one block.
function nearestBlockIndex(tree: ElementTree, index: number): number {
  const chain = tree.chainFrom(index);
  for (const current of chain) {
    const display = tree.elementAt(current).display;
    if (display !== 'inline' && display !== 'contents') {
      return current;
    }
  }
  // Without a block ancestor the text belongs to the root, which is the last element of the chain.
  return chain[chain.length - 1] ?? index;
}

export function measureText(
  tree: ElementTree,
  text: PageText,
  controlledIds: ReadonlySet<string>,
): MeasuredText {
  const index = text.elementIndex;
  const element = tree.elementAt(index);
  const subject = rectangleOf(text.box);
  const visibleShare = visibleShareOf(tree, index, subject);
  const isOutside = isOutsideReachableArea(tree, index, subject);
  const opacity = cumulativeOpacity(tree, index);
  const clipsBackgroundToText = tree
    .chainFrom(index)
    .some((current) => tree.elementAt(current).isBackgroundClippedToText);
  const textColor = clipsBackgroundToText ? null : element.textFillColor;
  // Faded out by its color and opacity together, the same way the transparent rule judges it.
  const isTransparent = textColor !== null && textColor.alpha * opacity < MINIMUM_VISIBLE_ALPHA;
  const isHidden = visibleShare < MINIMUM_VISIBLE_SHARE || isOutside || isTransparent;

  return {
    text: (text.isAfterLineBreak ? ' ' : '') + text.text,
    box: text.box,
    blockIndex: nearestBlockIndex(tree, index),
    effectiveFontSizePx: effectiveFontSizePx(tree, index),
    opacity,
    textColor,
    backgroundColor: element.isSvg || clipsBackgroundToText ? null : backgroundBehind(tree, index),
    visibleShare,
    isOutsideReachableArea: isOutside,
    isCommonUiPattern: isCommonUiPattern(tree, index, subject, isHidden, controlledIds),
  };
}

export function measureAttribute(
  tree: ElementTree,
  attribute: PageAttribute,
  controlledIds: ReadonlySet<string>,
): MeasuredAttribute {
  const index = attribute.elementIndex;
  const owner = tree.elementAt(index);
  const subject = rectangleOf(owner.box);
  const visibleShare = visibleShareOf(tree, index, subject);
  const isHidden =
    visibleShare < MINIMUM_VISIBLE_SHARE ||
    isOutsideReachableArea(tree, index, subject) ||
    cumulativeOpacity(tree, index) < MINIMUM_VISIBLE_ALPHA;
  return {
    name: attribute.name,
    value: attribute.value,
    box: owner.box,
    isCommonUiPattern: isCommonUiPattern(tree, index, subject, isHidden, controlledIds),
  };
}
