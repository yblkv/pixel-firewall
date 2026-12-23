import type { AnalyzedEntry } from './analyze-frame.js';
import { analyzeFrameFacts } from './analyze-frame.js';
import type { CollectedFrames, CollectedSkippedFrame } from './collect-frames.js';
import { type RenderedText, renderedTextsOf } from './rendered-texts.js';
import type { PageFacts, PageWindow } from './snapshot.js';

// What the analysis of the collected frames gives before the pending texts are judged.
export interface CollectionAnalysis {
  readonly entries: readonly AnalyzedEntry[];
  readonly renderedTexts: readonly RenderedText[];
  readonly truncated: boolean;
  readonly skippedFrames: readonly CollectedSkippedFrame[];
  // The window of the page's main frame: the screen, its scroll position and the size of the page. Null when the main
  // frame was not read.
  readonly mainWindow: PageWindow | null;
}

// The page sends JSON text (see collectPageFacts). The text is produced by our own collector, so its
// shape is trusted here, not checked field by field.
function readPageFacts(json: string): PageFacts {
  const facts: PageFacts = JSON.parse(json);
  return facts;
}

// Runs the analysis on what the collector read. Shared by the page scan and the MCP proxy, so both give
// the same findings for the same page.
export function analyzeCollectedFrames(collected: CollectedFrames): CollectionAnalysis {
  const entries: AnalyzedEntry[] = [];
  const renderedTexts: RenderedText[] = [];
  let truncated = false;
  let mainWindow: PageWindow | null = null;
  for (const [unitIndex, unit] of collected.units.entries()) {
    const facts = readPageFacts(unit.factsJson);
    entries.push(...analyzeFrameFacts(facts, unitIndex, unit.origin));
    renderedTexts.push(...renderedTextsOf(facts, unit.origin));
    truncated = truncated || facts.truncated;
    if (unit.isMainFrame) {
      mainWindow = facts.window;
    }
  }
  return {
    entries,
    renderedTexts,
    truncated,
    skippedFrames: collected.skippedFrames,
    mainWindow,
  };
}
