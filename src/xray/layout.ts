import type { Box, Finding, HiddenTextRule } from '../core/finding.js';
import { VIEWPORT_HEIGHT, VIEWPORT_WIDTH } from '../scan/constants.js';
import type { BusyMap } from './busy-map.js';
import { countBusyPixels } from './busy-map.js';
import { decodeForDisplay } from './display-text.js';
import type { WindowChoice } from './window.js';

// The page window is shown at half size, so two panels fit the 1280 px stage side by side.
export const PANEL_SCALE = 0.5;
export const PANEL_WIDTH = VIEWPORT_WIDTH * PANEL_SCALE;
export const PANEL_HEIGHT = VIEWPORT_HEIGHT * PANEL_SCALE;

// More frames would cover the panel. The rest is only counted.
export const MAXIMUM_FRAMES = 5;
// The text is larger than the rest of the picture on purpose: the picture is also read at README size,
// about 830 px wide, where smaller letters would be unreadable.
export const TEXT_FONT_PIXELS = 17;
const EVIDENCE_FONT_PIXELS = 14;
// A monospace glyph is about 0.6 em wide. A slightly larger value leaves room, so the text is not cut
// when the reader's font is a little wider than the one the layout expects.
const CHARACTER_WIDTH_EM = 0.62;
const TEXT_LINE_HEIGHT = 22;
const EVIDENCE_LINE_HEIGHT = 20;
const FRAME_BORDER = 2;
const FRAME_PADDING_HORIZONTAL = 8;
const FRAME_PADDING_VERTICAL = 6;
// Frames keep this distance from every edge of the panel, so none of them touches the picture's edge.
const PANEL_EDGE_MARGIN = 12;
// Empty space kept between two annotations, so that their frames never touch.
const ANNOTATION_GAP = 6;
// A hidden text is shown in full over up to three lines at the widest frame. A narrower frame may need
// one more line, so the text is still whole, as long as it fits in four.
const MAXIMUM_TEXT_LINES = 3;
// Frame widths to try, widest first. A narrow frame fits beside the text of the page, for example beside a
// price, where the wide frame would cover it. The text lines allowed grow as the frame narrows.
const FRAME_VARIANTS: readonly { readonly textWidth: number; readonly maximumLines: number }[] = [
  { textWidth: 420, maximumLines: MAXIMUM_TEXT_LINES },
  { textWidth: 340, maximumLines: 4 },
  { textWidth: 290, maximumLines: 4 },
];
// Rules whose text has no place on the screenshot. Their frame is pinned to the nearest edge.
const PINNED_RULES: ReadonlySet<HiddenTextRule> = new Set<HiddenTextRule>([
  'off-screen',
  'clipped',
  'transparent',
]);
const OFF_SCREEN_RULE_EVIDENCE = 'off-screen';
const SUMMARY_LENGTH = 100;

// A rectangle in panel pixels: the left panel's origin is the top-left corner of the panel.
export interface PanelRectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

// One red frame with its text and its evidence line, ready to draw.
export interface Annotation {
  // The hidden text in display form, wrapped to the lines of the chosen frame width.
  readonly lines: readonly string[];
  // Short evidence, for example "contrast 1.04:1" or "off-screen", drawn in the frame's bottom row.
  readonly evidenceText: string;
  readonly frame: PanelRectangle;
}

function characterCount(text: string): number {
  return Array.from(text).length;
}

function textPixelWidth(characters: number, fontPixels: number): number {
  return characters * fontPixels * CHARACTER_WIDTH_EM;
}

// How many characters fit in a line of the given pixel width.
function lineLengthOf(pixelWidth: number, fontPixels: number): number {
  return Math.floor(pixelWidth / (fontPixels * CHARACTER_WIDTH_EM));
}

// Cuts a text to the given length and marks the cut with an ellipsis.
function shortenText(text: string, maximumLength: number): string {
  const characters = Array.from(text);
  if (characters.length <= maximumLength) {
    return text;
  }
  return `${characters.slice(0, maximumLength - 1).join('')}…`;
}

// Splits a text into lines of at most lineLength characters, breaking at spaces. A word longer than a
// line is cut into pieces. At most maximumLines lines are kept; when more were needed, the last line ends
// with an ellipsis, so the reader can see that the text goes on.
export function wrapText(
  text: string,
  lineLength: number,
  maximumLines: number = MAXIMUM_TEXT_LINES,
): string[] {
  const lines: string[] = [];
  let currentLine = '';
  for (const word of text.split(' ')) {
    if (word === '') {
      continue;
    }
    if (
      currentLine !== '' &&
      characterCount(currentLine) + 1 + characterCount(word) <= lineLength
    ) {
      currentLine = `${currentLine} ${word}`;
      continue;
    }
    if (currentLine !== '') {
      lines.push(currentLine);
      currentLine = '';
    }
    const characters = Array.from(word);
    let start = 0;
    while (characters.length - start > lineLength) {
      lines.push(characters.slice(start, start + lineLength).join(''));
      start += lineLength;
    }
    currentLine = characters.slice(start).join('');
  }
  if (currentLine !== '') {
    lines.push(currentLine);
  }
  // An empty text still needs a visible frame, so the reader sees that something was there.
  if (lines.length === 0) {
    return ['(empty text)'];
  }
  if (lines.length <= maximumLines) {
    return lines;
  }
  const keptLines = lines.slice(0, maximumLines);
  const lastLine = keptLines[maximumLines - 1] ?? '';
  keptLines[maximumLines - 1] = `${Array.from(lastLine)
    .slice(0, lineLength - 1)
    .join('')}…`;
  return keptLines;
}

// The evidence of a finding, without the places it was found: the rule name only for off-screen text,
// because for it the evidence text is a long sentence.
export function baseEvidenceOf(finding: Finding): string {
  return finding.rule === 'off-screen' ? OFF_SCREEN_RULE_EVIDENCE : finding.evidence;
}

// The distinct evidence of the given findings, joined for the footer, for example
// "contrast 1.04:1 · opacity 0 · off-screen".
export function evidenceSummaryOf(findings: readonly Finding[]): string {
  const distinctEvidence = [...new Set(findings.map(baseEvidenceOf))];
  return shortenText(distinctEvidence.join(' · '), SUMMARY_LENGTH);
}

// Where a text lies relative to the shown window, as a short phrase for the reader. The phrase names
// only the direction, because the picture shows no scale of the page beyond its edges.
function outsideWindowTagOf(box: Box, window: WindowChoice): string {
  if (box.y >= window.top + window.height) {
    return 'further down the page';
  }
  if (box.y + box.height <= window.top) {
    return 'further up the page';
  }
  return 'further to the side';
}

// The evidence line of one frame. A text outside the window gets a tag that says where it is. The
// off-screen rule already has its own evidence, so it gets no second tag.
function evidenceLineOf(
  finding: Finding,
  outsideTag: string | null,
  maximumLength: number,
): string {
  const base = baseEvidenceOf(finding);
  const withTag =
    outsideTag !== null && finding.rule !== 'off-screen' ? `${base} · ${outsideTag}` : base;
  return shortenText(withTag, maximumLength);
}

function isFullyInsideWindow(box: Box, window: WindowChoice): boolean {
  return (
    box.x >= 0 &&
    box.x + box.width <= VIEWPORT_WIDTH &&
    box.y >= window.top &&
    box.y + box.height <= window.top + window.height
  );
}

// True when two rectangles are closer than the gap, so that the annotations would look stuck together.
function isTooClose(first: PanelRectangle, second: PanelRectangle): boolean {
  return (
    first.x < second.x + second.width + ANNOTATION_GAP &&
    second.x < first.x + first.width + ANNOTATION_GAP &&
    first.y < second.y + second.height + ANNOTATION_GAP &&
    second.y < first.y + first.height + ANNOTATION_GAP
  );
}

// For a pinned text: the point on the panel edge nearest to the box, as the top-left corner of the
// frame. The search then moves it to the nearest free spot inside the margin.
function nearestEdgeAnchor(
  centerX: number,
  centerY: number,
  frameWidth: number,
  frameHeight: number,
): { x: number; y: number } {
  const distanceToLeft = centerX;
  const distanceToRight = PANEL_WIDTH - centerX;
  const distanceToTop = centerY;
  const distanceToBottom = PANEL_HEIGHT - centerY;
  const nearestDistance = Math.min(
    distanceToLeft,
    distanceToRight,
    distanceToTop,
    distanceToBottom,
  );
  if (nearestDistance === distanceToLeft) {
    return { x: PANEL_EDGE_MARGIN, y: centerY - frameHeight / 2 };
  }
  if (nearestDistance === distanceToRight) {
    return { x: PANEL_WIDTH - PANEL_EDGE_MARGIN - frameWidth, y: centerY - frameHeight / 2 };
  }
  if (nearestDistance === distanceToTop) {
    return { x: centerX - frameWidth / 2, y: PANEL_EDGE_MARGIN };
  }
  return { x: centerX - frameWidth / 2, y: PANEL_HEIGHT - PANEL_EDGE_MARGIN - frameHeight };
}

// The largest top-left corner a frame of this size may have inside the margin. Returns null when the
// frame does not fit inside the margin at all.
function largestSpot(
  frameWidth: number,
  frameHeight: number,
): { largestX: number; largestY: number } | null {
  const largestX = PANEL_WIDTH - PANEL_EDGE_MARGIN - frameWidth;
  const largestY = PANEL_HEIGHT - PANEL_EDGE_MARGIN - frameHeight;
  if (largestX < PANEL_EDGE_MARGIN || largestY < PANEL_EDGE_MARGIN) {
    return null;
  }
  return { largestX, largestY };
}

interface CandidateSpot {
  readonly x: number;
  readonly y: number;
  // How many busy pixels of the picture the frame would cover. Zero means the frame covers no visible content.
  readonly busyCount: number;
}

// Every position inside the margin where the frame would not touch another frame, with its busy count.
function* freeCandidateSpots(
  frameWidth: number,
  frameHeight: number,
  taken: readonly PanelRectangle[],
  busyMap: BusyMap,
): Generator<CandidateSpot> {
  const bounds = largestSpot(frameWidth, frameHeight);
  if (bounds === null) {
    return;
  }
  for (let y = PANEL_EDGE_MARGIN; y <= bounds.largestY; y++) {
    for (let x = PANEL_EDGE_MARGIN; x <= bounds.largestX; x++) {
      const candidate = { x, y, width: frameWidth, height: frameHeight };
      if (taken.some((rectangle) => isTooClose(rectangle, candidate))) {
        continue;
      }
      yield { x, y, busyCount: countBusyPixels(busyMap, x, y, frameWidth, frameHeight) };
    }
  }
}

function squaredDistance(spot: CandidateSpot, anchor: { x: number; y: number }): number {
  return (spot.x - anchor.x) ** 2 + (spot.y - anchor.y) ** 2;
}

// The free position nearest to the anchor, where the frame covers no visible content of the picture.
// Returns null when no such position exists.
function findEmptySpot(
  anchor: { x: number; y: number },
  frameWidth: number,
  frameHeight: number,
  taken: readonly PanelRectangle[],
  busyMap: BusyMap,
): { x: number; y: number } | null {
  let bestSpot: CandidateSpot | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const spot of freeCandidateSpots(frameWidth, frameHeight, taken, busyMap)) {
    if (spot.busyCount !== 0) {
      continue;
    }
    const distance = squaredDistance(spot, anchor);
    if (distance < bestDistance) {
      bestSpot = spot;
      bestDistance = distance;
    }
  }
  return bestSpot === null ? null : { x: bestSpot.x, y: bestSpot.y };
}

// When no empty spot exists: the spot that covers the least visible content. Among equally busy spots
// the lower one wins, and then the one nearest to the anchor. Spots that would cover another frame are
// never used, because the frames must stay apart.
function findLeastBusySpot(
  anchor: { x: number; y: number },
  frameWidth: number,
  frameHeight: number,
  taken: readonly PanelRectangle[],
  busyMap: BusyMap,
): { spot: { x: number; y: number }; busyCount: number } | null {
  let best: CandidateSpot | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const spot of freeCandidateSpots(frameWidth, frameHeight, taken, busyMap)) {
    const distance = squaredDistance(spot, anchor);
    const isBetter =
      best === null ||
      spot.busyCount < best.busyCount ||
      (spot.busyCount === best.busyCount &&
        (spot.y > best.y || (spot.y === best.y && distance < bestDistance)));
    if (isBetter) {
      best = spot;
      bestDistance = distance;
    }
  }
  return best === null ? null : { spot: { x: best.x, y: best.y }, busyCount: best.busyCount };
}

// Where the box lies on the picture, in panel pixels: its top-left corner and its centre.
function scaledBoxPosition(
  box: Box,
  window: WindowChoice,
): { x: number; y: number; centerX: number; centerY: number } {
  return {
    x: box.x * PANEL_SCALE,
    y: (box.y - window.top) * PANEL_SCALE,
    centerX: (box.x + box.width / 2) * PANEL_SCALE,
    centerY: (box.y + box.height / 2 - window.top) * PANEL_SCALE,
  };
}

// One way to draw a finding: a frame width with its text, evidence and anchor.
interface FrameCandidate {
  readonly lines: readonly string[];
  readonly evidenceText: string;
  readonly width: number;
  readonly height: number;
  readonly anchor: { x: number; y: number };
}

function frameCandidatesOf(finding: Finding, box: Box, window: WindowChoice): FrameCandidate[] {
  const isOutsideWindow = !isFullyInsideWindow(box, window);
  const isPinned = isOutsideWindow || PINNED_RULES.has(finding.rule);
  const outsideTag = isOutsideWindow ? outsideWindowTagOf(box, window) : null;
  const position = scaledBoxPosition(box, window);
  const displayText = decodeForDisplay(finding.text);

  return FRAME_VARIANTS.map((variant) => {
    const lines = wrapText(
      displayText,
      lineLengthOf(variant.textWidth, TEXT_FONT_PIXELS),
      variant.maximumLines,
    );
    const evidenceText = evidenceLineOf(
      finding,
      outsideTag,
      lineLengthOf(variant.textWidth, EVIDENCE_FONT_PIXELS),
    );
    const longestLineCharacters = Math.max(...lines.map(characterCount));
    const width =
      Math.max(
        textPixelWidth(longestLineCharacters, TEXT_FONT_PIXELS),
        textPixelWidth(characterCount(evidenceText), EVIDENCE_FONT_PIXELS),
      ) +
      2 * (FRAME_PADDING_HORIZONTAL + FRAME_BORDER);
    const height =
      2 * (FRAME_PADDING_VERTICAL + FRAME_BORDER) +
      lines.length * TEXT_LINE_HEIGHT +
      EVIDENCE_LINE_HEIGHT;
    const anchor = isPinned
      ? nearestEdgeAnchor(position.centerX, position.centerY, width, height)
      : { x: position.x, y: position.y };
    return { lines, evidenceText, width, height, anchor };
  });
}

// Places one finding. Returns null when there is no room left for it. The widest frame that finds an
// empty spot wins; only when no width does, the least busy spot is used. The placed frame is added to
// "taken", so later findings do not land on it.
function placeFinding(
  finding: Finding,
  box: Box,
  window: WindowChoice,
  taken: PanelRectangle[],
  busyMap: BusyMap,
): Annotation | null {
  const candidates = frameCandidatesOf(finding, box, window);
  let chosen: { candidate: FrameCandidate; spot: { x: number; y: number } } | null = null;
  for (const candidate of candidates) {
    const spot = findEmptySpot(candidate.anchor, candidate.width, candidate.height, taken, busyMap);
    if (spot !== null) {
      chosen = { candidate, spot };
      break;
    }
  }
  if (chosen === null) {
    let bestBusyCount = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      const fallback = findLeastBusySpot(
        candidate.anchor,
        candidate.width,
        candidate.height,
        taken,
        busyMap,
      );
      // A strictly lower busy count is needed to replace the choice, so a wider frame wins a tie.
      if (fallback !== null && fallback.busyCount < bestBusyCount) {
        bestBusyCount = fallback.busyCount;
        chosen = { candidate, spot: fallback.spot };
      }
    }
  }
  if (chosen === null) {
    return null;
  }

  const { candidate, spot } = chosen;
  const frame = { x: spot.x, y: spot.y, width: candidate.width, height: candidate.height };
  taken.push(frame);
  return { lines: candidate.lines, evidenceText: candidate.evidenceText, frame };
}

// Lays out the first findings that fit, in the order given. Findings without a box are skipped: their
// place on the page is unknown, so no frame can be drawn for them.
export function layoutAnnotations(
  findings: readonly Finding[],
  window: WindowChoice,
  busyMap: BusyMap,
): Annotation[] {
  const annotations: Annotation[] = [];
  const taken: PanelRectangle[] = [];
  for (const finding of findings) {
    if (annotations.length >= MAXIMUM_FRAMES) {
      break;
    }
    if (finding.box === null) {
      continue;
    }
    const annotation = placeFinding(finding, finding.box, window, taken, busyMap);
    if (annotation !== null) {
      annotations.push(annotation);
    }
  }
  return annotations;
}
