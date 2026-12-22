import type { Box, HiddenTextRule } from '../core/finding.js';
import { isCoveredByOtherPaint, paintedIndexesOf } from './analysis/background.js';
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

// The order is the policy: a text gets one hiding finding from the first rule that matches.
const HIDING_RULES: readonly HidingRule[] = [
  { rule: 'transparent', check: checkTransparent },
  { rule: 'tiny-font', check: checkTinyFont },
  { rule: 'off-screen', check: checkOffScreen },
  { rule: 'clipped', check: checkClipped },
  { rule: 'low-contrast', check: checkLowContrast },
];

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

// The first hiding rule that matches a text, with its evidence. Low contrast is only trusted when no other
// painted element covers the text: such an element may be the real background, which is then unknown.
// That check needs the whole painted list, so it runs only here, for a text that is otherwise low-contrast.
function findHidingEvidence(
  tree: ElementTree,
  paintedIndexes: readonly number[],
  elementIndex: number,
  measured: MeasuredText,
): { rule: HiddenTextRule; evidence: string } | undefined {
  for (const { rule, check } of HIDING_RULES) {
    const evidence = check(measured);
    if (evidence === undefined) {
      continue;
    }
    const center = {
      x: measured.box.x + measured.box.width / 2,
      y: measured.box.y + measured.box.height / 2,
    };
    if (
      rule === 'low-contrast' &&
      isCoveredByOtherPaint(tree, paintedIndexes, elementIndex, center)
    ) {
      return undefined;
    }
    return { rule, evidence };
  }
  return undefined;
}

// Turns the facts of one frame into findings. Boxes are moved into the main document's coordinates.
// Text is checked in document order, so the list can later be merged neighbour by neighbour.
export function analyzeFrameFacts(
  facts: PageFacts,
  frameIndex: number,
  frameOrigin: Point,
): LocatedFinding[] {
  const tree = new ElementTree(facts);
  const paintedIndexes = paintedIndexesOf(tree);
  const controlledIds = new Set(facts.controlledIds);
  const located: LocatedFinding[] = [];

  for (const pageText of facts.texts) {
    const measured = measureText(tree, pageText, controlledIds);
    const box = toMainDocumentBox(measured.box, frameOrigin);
    const blockKey = `${frameIndex}:${measured.blockIndex}`;
    const hiding = findHidingEvidence(tree, paintedIndexes, pageText.elementIndex, measured);
    if (hiding !== undefined) {
      located.push({
        blockKey,
        finding: {
          channel: 'dom',
          rule: hiding.rule,
          text: measured.text,
          isCommonUiPattern: measured.isCommonUiPattern,
          evidence: hiding.evidence,
          box,
        },
      });
    }
    // Hidden Unicode counts even in visible text, so it is checked for every node.
    const hiddenUnicode = findHiddenUnicode(measured.text);
    if (hiddenUnicode !== undefined) {
      located.push({
        blockKey,
        finding: {
          channel: 'dom',
          rule: 'invisible-unicode',
          text: hiddenUnicode.hiddenText,
          isCommonUiPattern: measured.isCommonUiPattern,
          evidence: hiddenUnicode.evidence,
          box,
        },
      });
    }
  }

  for (const [attributeIndex, pageAttribute] of facts.attributes.entries()) {
    const attribute = measureAttribute(tree, pageAttribute, controlledIds);
    const evidence = checkSuspiciousMetadata(attribute);
    if (evidence !== undefined) {
      located.push({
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
      });
    }
  }

  return located;
}
