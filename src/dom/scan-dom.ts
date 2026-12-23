import type { Frame, Page } from 'playwright-core';
import type { Box, Finding } from '../core/finding.js';
import { analyzeCollectedFrames, type CollectionAnalysis } from './analyze-collected.js';
import { collectFramesInPage, type PageScripts } from './collect-frames.js';
import { collectPageFacts } from './collector.js';
import { readFrameContentOrigin } from './frame-origin.js';
import { joinSplitCommands, type LocatedFinding, mergeAdjacentFindings } from './merge.js';
import { boxesOverlap } from './paint/plan-passes.js';
import { probePageTexts } from './paint/probe-page.js';
import { resolvePendingTexts } from './paint/resolve-pending.js';
import type { RenderedText } from './rendered-texts.js';
import { visibleTextsOf } from './visible-texts.js';

// A frame that could not be checked. It is listed, never dropped silently.
export interface SkippedFrame {
  readonly url: string;
  readonly reason: string;
}

export interface DomScanResult {
  readonly findings: readonly Finding[];
  // True when something was cut: a frame had more text nodes than the collector keeps, or a text or
  // attribute was longer than the limit. The rest of that frame was not checked.
  readonly truncated: boolean;
  // Frames that went away or failed during the scan. Their text was not checked.
  readonly skippedFrames: readonly SkippedFrame[];
  // The texts of the page that are not hidden: every text read from the page, minus the flagged ones.
  readonly visibleTexts: readonly string[];
  // Every rendered text of the page with its place, whether or not it is hidden. The verification after a
  // scroll needs it: a hidden text that is no longer reported is not proof that it is visible.
  readonly renderedTexts: readonly RenderedText[];
  // Texts that kept changing on the page while they were checked, and are not commands. They are not blocked, and
  // the caller tells the user that they were not checked against the picture.
  readonly movingTextCount: number;
}

// The page-side functions as text. The same text is used by this scan and by the Playwright MCP proxy,
// which sends the collector into the MCP server process (see src/mcp).
export const PAGE_SCRIPTS: PageScripts = {
  pageFacts: collectPageFacts.toString(),
  frameOrigin: readFrameContentOrigin.toString(),
};

// Turns the analysis and the resolved findings into the scan result. Shared by the page scan and the MCP
// proxy, so both give the same findings for the same page.
export function buildDomScanResult(
  analysis: CollectionAnalysis,
  located: readonly LocatedFinding[],
  movingTextCount: number,
): DomScanResult {
  // The visible texts are compared with every hidden piece, before the pieces are joined. A joined command is not
  // the text of any page node, so a piece left out here would be listed as visible text and pass the second layer.
  const visibleTexts = visibleTextsOf(
    analysis.renderedTexts.map((rendered) => rendered.text),
    located.map((item) => item.finding.text),
  );
  const findings = joinSplitCommands(mergeAdjacentFindings(located));
  return {
    findings,
    truncated: analysis.truncated,
    skippedFrames: analysis.skippedFrames,
    visibleTexts,
    renderedTexts: analysis.renderedTexts,
    movingTextCount,
  };
}

// Checks every frame of the page. The page is scrolled to a text only to take its picture, and it is scrolled back
// to where it was. Nothing is added or restyled on the page for longer than one picture.
export async function scanDom(page: Page): Promise<DomScanResult> {
  return scanFrames(page, page.frames());
}

// The result of a check of some places of the page (see scanDomNear). `unverifiedBoxes` are the boxes of texts over
// those places that could not be judged by their pictures, so a place over one of them cannot be confirmed.
export interface NearScanResult extends DomScanResult {
  readonly unverifiedBoxes: readonly Box[];
}

// Checks the texts over the given boxes again, after a scroll (see verify-dom-findings.ts). The page is not scrolled:
// the caller has scrolled to the places already, and only the texts over them are photographed.
export async function scanDomNear(page: Page, boxes: readonly Box[]): Promise<NearScanResult> {
  const frames = page.frames();
  const isInScope = (box: Box): boolean => boxes.some((place) => boxesOverlap(box, place));
  const collected = await collectFramesInPage(page, frames, PAGE_SCRIPTS);
  const resolved = await resolvePendingTexts(analyzeCollectedFrames(collected), {
    reach: 'no-scroll',
    probe: (request) => probePageTexts(page, frames, request, PAGE_SCRIPTS),
    collect: () => collectFramesInPage(page, frames, PAGE_SCRIPTS),
    isInScope,
  });
  return {
    ...buildDomScanResult(resolved.analysis, resolved.located, resolved.movingTextCount),
    unverifiedBoxes: resolved.movingBoxes,
  };
}

// Scans the page and reads the given frames' sessions. Frames that are not in the list are not checked
// through their own sessions, but the same-process frames of the main tree are always read.
// Exported so that a test can pass a frame that has been detached.
export async function scanFrames(page: Page, frames: readonly Frame[]): Promise<DomScanResult> {
  const collected = await collectFramesInPage(page, frames, PAGE_SCRIPTS);
  const resolved = await resolvePendingTexts(analyzeCollectedFrames(collected), {
    reach: 'scroll',
    probe: (request) => probePageTexts(page, frames, request, PAGE_SCRIPTS),
    collect: () => collectFramesInPage(page, frames, PAGE_SCRIPTS),
  });
  return buildDomScanResult(resolved.analysis, resolved.located, resolved.movingTextCount);
}
