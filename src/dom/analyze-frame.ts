import type { RgbColor } from '../color/rgb.js';
import { compositeOver } from '../color/rgb.js';
import type { Box, HiddenTextRule } from '../core/finding.js';
import { isInstructionLike } from '../injection/score.js';
import { isCoveredByOtherPaint, pageBaseColorOf, paintedIndexesOf } from './analysis/background.js';
import { ElementTree } from './analysis/element-tree.js';
import { measureAttribute, measureText } from './analysis/measure.js';
import type { MeasuredText } from './measured.js';
import type { LocatedFinding } from './merge.js';
import { checkClipped } from './rules/clipped.js';
import { findHiddenUnicode } from './rules/invisible-unicode.js';
import { checkLowContrast } from './rules/low-contrast.js';
import { checkOffScreen } from './rules/off-screen.js';
import { checkSuspiciousMetadata } from './rules/suspicious-metadata.js';
import { checkTinyFont } from './rules/tiny-font.js';
import { checkTransparent } from './rules/transparent.js';
import type { PageFacts } from './snapshot.js';

interface HidingRule {
  readonly rule: HiddenTextRule;
  readonly check: (node: MeasuredText) => string | undefined;
}

// Rules that judge the text by its own style and place. The order is the policy: a text gets one such finding
// from the first rule that matches. Low contrast is not in this list: it needs a known background.
const STYLE_RULES: readonly HidingRule[] = [
  { rule: 'transparent', check: checkTransparent },
  { rule: 'tiny-font', check: checkTinyFont },
  { rule: 'off-screen', check: checkOffScreen },
  { rule: 'clipped', check: checkClipped },
];

// A text whose paint the page facts cannot settle. The screenshot of its box decides later (see src/dom/paint).
export interface PendingText {
  // Same meaning as in LocatedFinding: pieces of one block are grouped together.
  readonly blockKey: string;
  readonly text: string;
  // Box in the main document's coordinates, the same place the screenshot is taken from.
  readonly box: Box;
  readonly isCommonUiPattern: boolean;
  // The color the reader would see the text in. Null when the text color is unknown (background-clip text).
  readonly expectedColor: RgbColor | null;
  // True when the text can be hidden with a highlight (see paint/probe-page.ts): a text node that is not SVG text
  // and not background-clip text. Other pending texts are judged by their color only (see decideTextPaint).
  readonly canToggle: boolean;
  // False for a text of a ::before or ::after, which is not a text node of the page.
  readonly isTextNode: boolean;
  // True when the styles give a known background on which the text is readable (the static contrast check is silent).
  // Then a picture that makes the text look low contrast is wrong: other paint covers the text (see hiddenVerdictOf).
  readonly isReadableByStyles: boolean;
}

// One item of a frame, in document order. A finding is final; a pending text waits for its screenshot.
export type AnalyzedEntry =
  | { readonly kind: 'finding'; readonly located: LocatedFinding }
  | { readonly kind: 'pending'; readonly pending: PendingText };

interface Point {
  readonly x: number;
  readonly y: number;
}

function toMainDocumentBox(box: Box, frameOrigin: Point): Box {
  return {
    x: box.x + frameOrigin.x,
    y: box.y + frameOrigin.y,
    width: box.width,
    height: box.height,
  };
}

// The first style rule that matches a text, with its evidence.
function findStyleEvidence(
  measured: MeasuredText,
): { rule: HiddenTextRule; evidence: string } | undefined {
  for (const { rule, check } of STYLE_RULES) {
    const evidence = check(measured);
    if (evidence !== undefined) {
      return { rule, evidence };
    }
  }
  return undefined;
}

// True when the element or one of its ancestors filters, masks or blends its content. Such a style can change
// what is painted under the text in a way the page facts do not show, so the screenshot must decide.
function isBlendedOrMasked(tree: ElementTree, index: number): boolean {
  return tree.chainFrom(index).some((current) => {
    const element = tree.elementAt(current);
    return (
      element.filter !== 'none' ||
      element.maskImage !== 'none' ||
      element.mixBlendMode !== 'normal' ||
      element.backdropFilter !== 'none'
    );
  });
}

// The text is judged by the screenshot when the page facts cannot tell its background: an image, a gradient,
// an SVG, a background-clip text, a filter, mask or blend mode, or another painted element that covers the text
// center. The other painted element may be the real background, so the background is unknown then.
function isPaintUndetermined(
  tree: ElementTree,
  paintedIndexes: readonly number[],
  elementIndex: number,
  measured: MeasuredText,
): boolean {
  if (measured.textColor === null || measured.backgroundColor === null) {
    return true;
  }
  if (isBlendedOrMasked(tree, elementIndex)) {
    return true;
  }
  const center = {
    x: measured.box.x + measured.box.width / 2,
    y: measured.box.y + measured.box.height / 2,
  };
  return isCoveredByOtherPaint(tree, paintedIndexes, elementIndex, center);
}

// The color the reader sees the text in. Without a known background, the page base color is used.
function expectedColorOf(tree: ElementTree, measured: MeasuredText): RgbColor | null {
  const textColor = measured.textColor;
  if (textColor === null) {
    return null;
  }
  return compositeOver(
    textColor,
    textColor.alpha * measured.opacity,
    measured.backgroundColor ?? pageBaseColorOf(tree.window),
  );
}

// A pending entry for a text whose paint is judged by its screenshot.
function pendingEntry(
  blockKey: string,
  tree: ElementTree,
  elementIndex: number,
  measured: MeasuredText,
  box: Box,
): AnalyzedEntry {
  const element = tree.elementAt(elementIndex);
  const isPseudoElement = element.localName.startsWith('::');
  return {
    kind: 'pending',
    pending: {
      blockKey,
      text: measured.text,
      box,
      isCommonUiPattern: measured.isCommonUiPattern,
      expectedColor: expectedColorOf(tree, measured),
      canToggle: measured.textColor !== null && !element.isSvg && !isPseudoElement,
      isTextNode: !isPseudoElement,
      isReadableByStyles:
        measured.backgroundColor !== null && checkLowContrast(measured) === undefined,
    },
  };
}

// Turns the facts of one frame into entries. Boxes are moved into the main document's coordinates.
// Text is checked in document order, so the list can later be merged neighbour by neighbour.
export function analyzeFrameFacts(
  facts: PageFacts,
  frameIndex: number,
  frameOrigin: Point,
): AnalyzedEntry[] {
  const tree = new ElementTree(facts);
  const paintedIndexes = paintedIndexesOf(tree);
  const controlledIds = new Set(facts.controlledIds);
  const entries: AnalyzedEntry[] = [];

  for (const pageText of facts.texts) {
    const measured = measureText(tree, pageText, controlledIds);
    const box = toMainDocumentBox(measured.box, frameOrigin);
    const blockKey = `${frameIndex}:${measured.blockIndex}`;
    const styleHiding = findStyleEvidence(measured);
    if (styleHiding !== undefined) {
      entries.push(findingEntry(blockKey, measured, box, styleHiding.rule, styleHiding.evidence));
    } else if (isPaintUndetermined(tree, paintedIndexes, pageText.elementIndex, measured)) {
      // A box with no area cannot be seen, and there is nothing to take a screenshot of.
      if (box.width > 0 && box.height > 0) {
        entries.push(pendingEntry(blockKey, tree, pageText.elementIndex, measured, box));
      }
    } else {
      const lowContrast = checkLowContrast(measured);
      if (lowContrast !== undefined) {
        entries.push(findingEntry(blockKey, measured, box, 'low-contrast', lowContrast));
      } else if (isInstructionLike(measured.text) && box.width > 0 && box.height > 0) {
        // A command is judged by its screenshot even when the styles say that it is visible: the styles cannot
        // tell everything that is painted over the text, and a command is worth the cost of one check.
        entries.push(pendingEntry(blockKey, tree, pageText.elementIndex, measured, box));
      }
    }
    // Hidden Unicode counts even in visible text, so it is checked for every node.
    const hiddenUnicode = findHiddenUnicode(measured.text);
    if (hiddenUnicode !== undefined) {
      entries.push(
        findingEntry(
          blockKey,
          measured,
          box,
          'invisible-unicode',
          hiddenUnicode.evidence,
          hiddenUnicode.hiddenText,
        ),
      );
    }
  }

  for (const [attributeIndex, pageAttribute] of facts.attributes.entries()) {
    const attribute = measureAttribute(tree, pageAttribute, controlledIds);
    const evidence = checkSuspiciousMetadata(attribute);
    if (evidence !== undefined) {
      entries.push({
        kind: 'finding',
        located: {
          // Attributes are never merged with text: each one gets its own block.
          blockKey: `${frameIndex}:attribute:${attributeIndex}`,
          finding: {
            channel: 'dom',
            rule: 'suspicious-metadata',
            text: attribute.value,
            isCommonUiPattern: attribute.isCommonUiPattern,
            evidence,
            box: toMainDocumentBox(attribute.box, frameOrigin),
          },
        },
      });
    }
  }

  return entries;
}

// A finding entry for a text. The text is the measured text, unless the rule reports another text.
function findingEntry(
  blockKey: string,
  measured: MeasuredText,
  box: Box,
  rule: HiddenTextRule,
  evidence: string,
  text: string = measured.text,
): AnalyzedEntry {
  return {
    kind: 'finding',
    located: {
      blockKey,
      finding: {
        channel: 'dom',
        rule,
        text,
        isCommonUiPattern: measured.isCommonUiPattern,
        evidence,
        box,
      },
    },
  };
}
