import type { CDPSession, Frame, Page } from 'playwright-core';
import { CLEANUP_MILLISECONDS, settleWithin } from '../browser/settle-within.js';
import type { Finding } from '../core/finding.js';
import { analyzeFrameFacts } from './analyze-frame.js';
import { type FramePoint, readFrameOriginInParent } from './frame-origin.js';
import {
  errorMessageOf,
  type FrameUnit,
  listSeparateFrames,
  readFrameTreeUnits,
} from './frame-units.js';
import { collectFrameFactsJson } from './isolated-world.js';
import { joinSplitCommands, type LocatedFinding, mergeAdjacentFindings } from './merge.js';
import type { PageFacts } from './snapshot.js';
import { type VisibleText, visibleTextsOf } from './visible-texts.js';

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
  // Every rendered text of the page, whether or not it is hidden. The verification after a scroll needs it:
  // a hidden text that is no longer reported is not proof that it is visible, only the text itself is.
  readonly visibleTexts: readonly VisibleText[];
}

// The page sends JSON text (see collectPageFacts). The text is produced by our own collector, so its
// shape is trusted here, not checked field by field.
function readPageFacts(json: string): PageFacts {
  const facts: PageFacts = JSON.parse(json);
  return facts;
}

// Closes a session this scan opened. The session may already be gone when its frame was removed, and
// then there is nothing to close, so the error is ignored.
async function closeSession(session: CDPSession): Promise<void> {
  await settleWithin(session.detach(), CLEANUP_MILLISECONDS);
}

// The main frame is read through the main page's own session. Any failure here means the scan cannot
// say anything about the page, so it throws instead of returning an empty result.
async function readMainFrameUnits(page: Page, sessions: CDPSession[]): Promise<FrameUnit[]> {
  try {
    const mainSession = await page.context().newCDPSession(page);
    sessions.push(mainSession);
    const units = await readFrameTreeUnits(mainSession, new Set());
    const mainUnit = units.find((unit) => unit.parentFrameId === null);
    if (mainUnit === undefined) {
      throw new Error('The frame tree has no main frame');
    }
    if (mainUnit.world.kind === 'failed') {
      throw new Error(mainUnit.world.reason);
    }
    return units;
  } catch (error) {
    throw new Error('The main frame of the page could not be scanned', { cause: error });
  }
}

// Where each frame's document starts in the main document. A child's position is measured in its
// parent, so the parent is resolved first. Each frame is computed once, even when several children ask.
class FrameOrigins {
  private readonly unitsById: Map<string, FrameUnit>;
  private readonly pending = new Map<string, Promise<FramePoint>>();

  constructor(units: readonly FrameUnit[]) {
    this.unitsById = new Map(units.map((unit) => [unit.frameId, unit]));
  }

  of(unit: FrameUnit): Promise<FramePoint> {
    const known = this.pending.get(unit.frameId);
    if (known !== undefined) {
      return known;
    }
    const origin = this.compute(unit);
    this.pending.set(unit.frameId, origin);
    return origin;
  }

  private async compute(unit: FrameUnit): Promise<FramePoint> {
    if (unit.parentFrameId === null) {
      return { x: 0, y: 0 };
    }
    const parent = this.unitsById.get(unit.parentFrameId);
    if (parent === undefined) {
      throw new Error('The parent frame is not part of the scan');
    }
    const parentWorld = parent.world;
    if (parentWorld.kind === 'failed') {
      throw new Error(`The parent frame could not be read: ${parentWorld.reason}`);
    }
    const parentOrigin = await this.of(parent);
    const offset = await readFrameOriginInParent(
      parent.session,
      parentWorld.contextId,
      unit.frameId,
    );
    return { x: parentOrigin.x + offset.x, y: parentOrigin.y + offset.y };
  }
}

// Checks every frame of the page. Reads only: nothing is scrolled, added or restyled on the page. The
// facts are collected in each frame's isolated world, so a page script cannot blind the scan.
// A failure in the main frame throws, because a scan that silently found nothing would look clean.
export async function scanDom(page: Page): Promise<DomScanResult> {
  return scanFrames(page, page.frames());
}

// Scans the page and reads the given frames' sessions. Frames that are not in the list are not checked
// through their own sessions, but the same-process frames of the main tree are always read.
// Exported so that a test can pass a frame that has been detached.
export async function scanFrames(page: Page, frames: readonly Frame[]): Promise<DomScanResult> {
  const sessions: CDPSession[] = [];
  try {
    const mainUnits = await readMainFrameUnits(page, sessions);
    const knownFrameIds = new Set(mainUnits.map((unit) => unit.frameId));
    const units: FrameUnit[] = [...mainUnits];
    const skippedFrames: SkippedFrame[] = [];

    const listing = await listSeparateFrames(page, frames);
    for (const failure of listing.failures) {
      skippedFrames.push({ url: failure.frame.url(), reason: failure.reason });
    }
    for (const { frame, session } of listing.sessions) {
      sessions.push(session);
      try {
        const frameUnits = await readFrameTreeUnits(session, knownFrameIds);
        for (const unit of frameUnits) {
          knownFrameIds.add(unit.frameId);
        }
        units.push(...frameUnits);
      } catch (error) {
        skippedFrames.push({ url: frame.url(), reason: errorMessageOf(error) });
      }
    }

    const located: LocatedFinding[] = [];
    const visibleTexts: VisibleText[] = [];
    let truncated = false;
    const origins = new FrameOrigins(units);
    for (const [unitIndex, unit] of units.entries()) {
      const world = unit.world;
      if (world.kind === 'failed') {
        skippedFrames.push({ url: unit.url, reason: world.reason });
        continue;
      }
      try {
        const origin = await origins.of(unit);
        const facts = readPageFacts(await collectFrameFactsJson(unit.session, world.contextId));
        located.push(...analyzeFrameFacts(facts, unitIndex, origin));
        visibleTexts.push(...visibleTextsOf(facts, origin));
        truncated = truncated || facts.truncated;
      } catch (error) {
        if (unit.parentFrameId === null) {
          throw new Error('The main frame of the page could not be scanned', { cause: error });
        }
        // A child frame is usually detached by a script during the scan. The scan goes on without it.
        skippedFrames.push({ url: unit.url, reason: errorMessageOf(error) });
      }
    }

    const findings = joinSplitCommands(mergeAdjacentFindings(located));
    return { findings, truncated, skippedFrames, visibleTexts };
  } finally {
    for (const session of sessions) {
      await closeSession(session);
    }
  }
}
