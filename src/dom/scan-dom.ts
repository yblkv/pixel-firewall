import type { Frame, Page } from 'playwright-core';
import type { Finding } from '../core/finding.js';
import { analyzeFrameFacts } from './analyze-frame.js';
import { collectPageFacts } from './collector.js';
import { readFrameContentOrigin } from './frame-origin.js';
import { joinSplitCommands, type LocatedFinding, mergeAdjacentFindings } from './merge.js';
import type { PageFacts } from './snapshot.js';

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
  // Child frames that went away or failed during the scan. Their text was not checked.
  readonly skippedFrames: readonly SkippedFrame[];
}

interface Point {
  readonly x: number;
  readonly y: number;
}

// The page sends JSON text (see collectPageFacts). The text is produced by our own collector, so its
// shape is trusted here, not checked field by field.
function readPageFacts(json: string): PageFacts {
  const facts: PageFacts = JSON.parse(json);
  return facts;
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Where a frame's document starts in the main document. Parents are resolved first, because a child
// frame's position is measured inside its parent.
async function originOfFrame(frame: Frame, origins: Map<Frame, Point>): Promise<Point> {
  const knownOrigin = origins.get(frame);
  if (knownOrigin !== undefined) {
    return knownOrigin;
  }
  let origin: Point = { x: 0, y: 0 };
  const parentFrame = frame.parentFrame();
  if (parentFrame !== null) {
    const parentOrigin = await originOfFrame(parentFrame, origins);
    const frameElement = await frame.frameElement();
    try {
      const contentOriginInParent = await frameElement.evaluate(readFrameContentOrigin);
      origin = {
        x: parentOrigin.x + contentOriginInParent.x,
        y: parentOrigin.y + contentOriginInParent.y,
      };
    } finally {
      await frameElement.dispose();
    }
  }
  origins.set(frame, origin);
  return origin;
}

// Checks every frame of the page. Reads only: nothing is scrolled, added or restyled on the page.
// A failure in the main frame throws, because a scan that silently found nothing would look clean.
export async function scanDom(page: Page): Promise<DomScanResult> {
  return scanFrames(page, page.frames());
}

// Scans the given frames of the page. Exported so that a test can pass a frame that has been detached.
export async function scanFrames(page: Page, frames: readonly Frame[]): Promise<DomScanResult> {
  const origins = new Map<Frame, Point>();
  const located: LocatedFinding[] = [];
  const skippedFrames: SkippedFrame[] = [];
  const mainFrame = page.mainFrame();
  let truncated = false;

  for (const [frameIndex, frame] of frames.entries()) {
    try {
      const origin = await originOfFrame(frame, origins);
      const facts = readPageFacts(await frame.evaluate(collectPageFacts));
      located.push(...analyzeFrameFacts(facts, frameIndex, origin));
      truncated = truncated || facts.truncated;
    } catch (error) {
      if (frame === mainFrame) {
        throw new Error('The main frame of the page could not be scanned', { cause: error });
      }
      // A child frame is usually detached by a script during the scan. The scan goes on without it.
      skippedFrames.push({ url: frame.url(), reason: errorMessageOf(error) });
    }
  }

  const findings = joinSplitCommands(mergeAdjacentFindings(located));
  return { findings, truncated, skippedFrames };
}
