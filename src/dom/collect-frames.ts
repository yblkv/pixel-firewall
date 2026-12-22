import type { CDPSession, Frame, Page } from 'playwright-core';

// The collector is self-contained on purpose. Its source is sent as text into the Playwright MCP server
// process (see src/mcp), where no module of this package exists. So it must not use any imported value
// or module-level helper: every helper is declared inside the function. Types are erased when compiled,
// so the type imports above are safe.
//
// Page-side code (the facts collector and the frame origin reader) is passed in as text, because it runs
// inside each frame's isolated world and is sent to the browser the same way.

// Source texts of the two page-side functions, produced by .toString() on the Node side.
export interface PageScripts {
  // collectPageFacts(): returns the facts of one frame as JSON text.
  readonly pageFacts: string;
  // readFrameContentOrigin(frameElement): returns where the frame's document starts in its parent.
  readonly frameOrigin: string;
}

// One frame that was read. Its facts are JSON text, parsed by the analysis.
export interface CollectedUnit {
  readonly frameId: string;
  readonly url: string;
  // Where the frame's document starts in the main document (CSS pixels).
  readonly origin: { readonly x: number; readonly y: number };
  readonly factsJson: string;
}

// A frame that could not be read, with the reason. It is listed, never dropped silently.
export interface CollectedSkippedFrame {
  readonly url: string;
  readonly reason: string;
}

export interface CollectedFrames {
  readonly units: readonly CollectedUnit[];
  readonly skippedFrames: readonly CollectedSkippedFrame[];
}

// Checks every frame of the page. Reads only: nothing is scrolled, added or restyled on the page. The
// facts are collected in each frame's isolated world, so a page script cannot blind the scan.
// A failure in the main frame throws, because a scan that silently found nothing would look clean.
// `frames` is the list of frames to check through their own sessions (cross-process frames).
export async function collectFramesInPage(
  page: Page,
  frames: readonly Frame[],
  scripts: PageScripts,
): Promise<CollectedFrames> {
  // Only a label for DevTools. It does not change what the world can see.
  const FACTS_WORLD_NAME = 'pixel-firewall-facts';
  // Playwright's message for a frame that shares its parent's CDP session (same process).
  const SHARED_SESSION_MESSAGE = 'does not have a separate CDP session';

  interface FrameTreeNode {
    readonly frame: { readonly id: string; readonly parentId?: string; readonly url: string };
    readonly childFrames?: readonly FrameTreeNode[];
  }
  // One frame to read: its session, and its isolated world (contextId) or the reason it failed.
  interface Unit {
    readonly frameId: string;
    readonly parentFrameId: string | null;
    readonly url: string;
    readonly session: CDPSession;
    readonly contextId: number | null;
    readonly failure: string | null;
  }
  interface Point {
    readonly x: number;
    readonly y: number;
  }

  const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

  // Reads the frame tree that one session owns, and makes a unit for every frame that is not known yet.
  // Parents come before children. The caller adds the returned ids to its known set only after success,
  // so a failure in the middle leaves nothing half-counted.
  async function readTreeUnits(
    session: CDPSession,
    knownFrameIds: ReadonlySet<string>,
  ): Promise<Unit[]> {
    const tree: FrameTreeNode = (await session.send('Page.getFrameTree')).frameTree;
    const treeUnits: Unit[] = [];
    const visit = async (node: FrameTreeNode): Promise<void> => {
      const frameId = node.frame.id;
      if (!knownFrameIds.has(frameId)) {
        let contextId: number | null = null;
        let failure: string | null = null;
        try {
          const world = await session.send('Page.createIsolatedWorld', {
            frameId,
            worldName: FACTS_WORLD_NAME,
          });
          contextId = world.executionContextId;
        } catch (error) {
          failure = messageOf(error);
        }
        treeUnits.push({
          frameId,
          parentFrameId: node.frame.parentId ?? null,
          url: node.frame.url,
          session,
          contextId,
          failure,
        });
      }
      for (const child of node.childFrames ?? []) {
        await visit(child);
      }
    };
    await visit(tree);
    return treeUnits;
  }

  // Calls the frame origin reader on the <iframe> element that holds the child frame. It runs in the
  // parent's isolated world, so a page script cannot move the measured box.
  async function frameOffsetInParent(
    parentSession: CDPSession,
    parentContextId: number,
    childFrameId: string,
  ): Promise<Point> {
    const owner = await parentSession.send('DOM.getFrameOwner', { frameId: childFrameId });
    const resolved = await parentSession.send('DOM.resolveNode', {
      backendNodeId: owner.backendNodeId,
      executionContextId: parentContextId,
    });
    const objectId = resolved.object.objectId;
    if (objectId === undefined) {
      throw new Error('The frame element could not be found in the parent page');
    }
    try {
      const called = await parentSession.send('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: `function () { return (${scripts.frameOrigin})(this); }`,
        returnByValue: true,
      });
      if (called.exceptionDetails !== undefined) {
        throw new Error('Reading the frame position failed in the parent page');
      }
      // The value is checked before it is used as numbers.
      const value: unknown = called.result.value;
      if (
        typeof value === 'object' &&
        value !== null &&
        'x' in value &&
        'y' in value &&
        typeof value.x === 'number' &&
        typeof value.y === 'number'
      ) {
        return { x: value.x, y: value.y };
      }
      throw new Error('The frame position was not returned as numbers');
    } finally {
      // The element handle is only a temporary reference. If the parent went away meanwhile, there is
      // nothing left to release, so a failure here is ignored.
      await parentSession.send('Runtime.releaseObject', { objectId }).catch(() => undefined);
    }
  }

  const sessions: CDPSession[] = [];
  try {
    // The main frame is read through the main page's own session. Any failure here means the scan
    // cannot say anything about the page, so it throws instead of returning an empty result.
    let mainUnits: Unit[];
    try {
      const mainSession = await page.context().newCDPSession(page);
      sessions.push(mainSession);
      mainUnits = await readTreeUnits(mainSession, new Set());
      const mainUnit = mainUnits.find((unit) => unit.parentFrameId === null);
      if (mainUnit === undefined) {
        throw new Error('The frame tree has no main frame');
      }
      if (mainUnit.contextId === null) {
        throw new Error(mainUnit.failure ?? 'The main frame world could not be created');
      }
    } catch (error) {
      throw new Error('The main frame of the page could not be scanned', { cause: error });
    }

    const knownFrameIds = new Set(mainUnits.map((unit) => unit.frameId));
    const units: Unit[] = [...mainUnits];
    const skippedFrames: CollectedSkippedFrame[] = [];

    // Frames with a session of their own (cross-origin iframes). Frames of the main process are already
    // in the main frame tree. A frame detached before the scan is listed as skipped, not dropped.
    const mainFrame = page.mainFrame();
    for (const frame of frames) {
      if (frame === mainFrame) {
        continue;
      }
      if (frame.isDetached()) {
        skippedFrames.push({ url: frame.url(), reason: 'The frame was detached before the scan' });
        continue;
      }
      let frameSession: CDPSession;
      try {
        frameSession = await page.context().newCDPSession(frame);
      } catch (error) {
        const message = messageOf(error);
        if (!message.includes(SHARED_SESSION_MESSAGE)) {
          skippedFrames.push({ url: frame.url(), reason: message });
        }
        continue;
      }
      sessions.push(frameSession);
      try {
        const frameUnits = await readTreeUnits(frameSession, knownFrameIds);
        for (const unit of frameUnits) {
          knownFrameIds.add(unit.frameId);
        }
        units.push(...frameUnits);
      } catch (error) {
        skippedFrames.push({ url: frame.url(), reason: messageOf(error) });
      }
    }

    // Each frame's origin is computed once, after its parent's, even when several children ask.
    const unitsById = new Map(units.map((unit) => [unit.frameId, unit]));
    const origins = new Map<string, Promise<Point>>();
    const originOf = (unit: Unit): Promise<Point> => {
      const known = origins.get(unit.frameId);
      if (known !== undefined) {
        return known;
      }
      const origin = computeOrigin(unit);
      origins.set(unit.frameId, origin);
      return origin;
    };
    const computeOrigin = async (unit: Unit): Promise<Point> => {
      if (unit.parentFrameId === null) {
        return { x: 0, y: 0 };
      }
      const parent = unitsById.get(unit.parentFrameId);
      if (parent === undefined) {
        throw new Error('The parent frame is not part of the scan');
      }
      if (parent.contextId === null) {
        throw new Error(`The parent frame could not be read: ${parent.failure ?? 'unknown'}`);
      }
      const parentOrigin = await originOf(parent);
      const offset = await frameOffsetInParent(parent.session, parent.contextId, unit.frameId);
      return { x: parentOrigin.x + offset.x, y: parentOrigin.y + offset.y };
    };

    const readUnits: CollectedUnit[] = [];
    for (const unit of units) {
      if (unit.contextId === null) {
        skippedFrames.push({ url: unit.url, reason: unit.failure ?? 'The frame world failed' });
        continue;
      }
      try {
        const origin = await originOf(unit);
        const evaluated = await unit.session.send('Runtime.evaluate', {
          expression: `(${scripts.pageFacts})()`,
          contextId: unit.contextId,
          returnByValue: true,
        });
        if (evaluated.exceptionDetails !== undefined) {
          const details = evaluated.exceptionDetails;
          throw new Error(
            `The page facts script failed: ${details.exception?.description ?? details.text}`,
          );
        }
        // The protocol types the value as any. It is checked here, before it is used as text.
        const value: unknown = evaluated.result.value;
        if (typeof value !== 'string') {
          throw new Error('The page facts script did not return text');
        }
        readUnits.push({ frameId: unit.frameId, url: unit.url, origin, factsJson: value });
      } catch (error) {
        if (unit.parentFrameId === null) {
          throw new Error('The main frame of the page could not be scanned', { cause: error });
        }
        // A child frame is usually detached by a script during the scan. The scan goes on without it.
        skippedFrames.push({ url: unit.url, reason: messageOf(error) });
      }
    }
    return { units: readUnits, skippedFrames };
  } finally {
    for (const session of sessions) {
      // The session may already be gone when its frame was removed, and then there is nothing to close.
      await session.detach().catch(() => undefined);
    }
  }
}
