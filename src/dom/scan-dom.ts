import type { Frame, Page } from 'playwright-core';
import type { Finding } from '../core/finding.js';
import { analyzeFrameFacts } from './analyze-frame.js';
import { type CollectedFrames, collectFramesInPage, type PageScripts } from './collect-frames.js';
import { collectPageFacts } from './collector.js';
import { readFrameContentOrigin } from './frame-origin.js';
import { joinSplitCommands, type LocatedFinding, mergeAdjacentFindings } from './merge.js';
import { type RenderedText, renderedTextsOf } from './rendered-texts.js';
import type { PageFacts } from './snapshot.js';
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
}

// The page-side functions as text. The same text is used by this scan and by the Playwright MCP proxy,
// which sends the collector into the MCP server process (see src/mcp).
export const PAGE_SCRIPTS: PageScripts = {
  pageFacts: collectPageFacts.toString(),
  frameOrigin: readFrameContentOrigin.toString(),
};

// The page sends JSON text (see collectPageFacts). The text is produced by our own collector, so its
// shape is trusted here, not checked field by field.
function readPageFacts(json: string): PageFacts {
  const facts: PageFacts = JSON.parse(json);
  return facts;
}

// Runs the analysis on what the collector read. Shared by the page scan and the MCP proxy, so both give
// the same findings for the same page.
export function analyzeCollectedFrames(collected: CollectedFrames): DomScanResult {
  const located: LocatedFinding[] = [];
  const renderedTexts: RenderedText[] = [];
  let truncated = false;
  for (const [unitIndex, unit] of collected.units.entries()) {
    const facts = readPageFacts(unit.factsJson);
    located.push(...analyzeFrameFacts(facts, unitIndex, unit.origin));
    renderedTexts.push(...renderedTextsOf(facts, unit.origin));
    truncated = truncated || facts.truncated;
  }
  const findings = joinSplitCommands(mergeAdjacentFindings(located));
  const visibleTexts = visibleTextsOf(
    renderedTexts.map((rendered) => rendered.text),
    findings.map((finding) => finding.text),
  );
  return {
    findings,
    truncated,
    skippedFrames: collected.skippedFrames,
    visibleTexts,
    renderedTexts,
  };
}

// Checks every frame of the page. Reads only: nothing is scrolled, added or restyled on the page.
export async function scanDom(page: Page): Promise<DomScanResult> {
  return scanFrames(page, page.frames());
}

// Scans the page and reads the given frames' sessions. Frames that are not in the list are not checked
// through their own sessions, but the same-process frames of the main tree are always read.
// Exported so that a test can pass a frame that has been detached.
export async function scanFrames(page: Page, frames: readonly Frame[]): Promise<DomScanResult> {
  const collected = await collectFramesInPage(page, frames, PAGE_SCRIPTS);
  return analyzeCollectedFrames(collected);
}
