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
  // True for the page's main frame. Its window is the screen the page is checked against.
  readonly isMainFrame: boolean;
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

// A frame that can run code: its session, its isolated world, and where its document starts in the main document.
export interface FrameWorld {
  readonly frameId: string;
  // Null for the main frame.
  readonly parentFrameId: string | null;
  readonly url: string;
  readonly origin: { readonly x: number; readonly y: number };
  readonly session: CDPSession;
  readonly contextId: number;
}

export interface OpenedFrameWorlds {
  // The main frame first, then the frames below it in the order of the frame tree.
  readonly worlds: readonly FrameWorld[];
  readonly skippedFrames: readonly CollectedSkippedFrame[];
  // Detaches the sessions of the frames. Call it once, when the worlds are not needed any more.
  readonly close: () => Promise<void>;
}

// Opens an isolated world in every frame of the page that can be read, and works out where each frame starts in
// the main document. Reads only: nothing is scrolled, added or restyled on the page. A failure in the main frame
// throws, because a scan that silently found nothing would look clean. A child frame that cannot be read is listed
// as skipped.
// `frames` is the list of frames to check through their own sessions (cross-process frames).
export async function openFrameWorlds(
  page: Page,
  frames: readonly Frame[],
  scripts: PageScripts,
): Promise<OpenedFrameWorlds> {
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
  const close = async (): Promise<void> => {
    for (const session of sessions) {
      // The session may already be gone when its frame was removed, and then there is nothing to close.
      await session.detach().catch(() => undefined);
    }
  };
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

    // Units come parents first, so a parent's origin is known when its child is reached. A frame whose
    // parent could not be read is skipped too.
    const unitsById = new Map(units.map((unit) => [unit.frameId, unit]));
    const originById = new Map<string, Point>();
    const worlds: FrameWorld[] = [];
    for (const unit of units) {
      if (unit.contextId === null) {
        skippedFrames.push({ url: unit.url, reason: unit.failure ?? 'The frame world failed' });
        continue;
      }
      try {
        let origin: Point = { x: 0, y: 0 };
        if (unit.parentFrameId !== null) {
          const parent = unitsById.get(unit.parentFrameId);
          const parentOrigin = originById.get(unit.parentFrameId);
          if (parent === undefined || parent.contextId === null || parentOrigin === undefined) {
            throw new Error('The parent frame could not be read');
          }
          const offset = await frameOffsetInParent(parent.session, parent.contextId, unit.frameId);
          origin = { x: parentOrigin.x + offset.x, y: parentOrigin.y + offset.y };
        }
        originById.set(unit.frameId, origin);
        worlds.push({
          frameId: unit.frameId,
          parentFrameId: unit.parentFrameId,
          url: unit.url,
          origin,
          session: unit.session,
          contextId: unit.contextId,
        });
      } catch (error) {
        if (unit.parentFrameId === null) {
          throw new Error('The main frame of the page could not be scanned', { cause: error });
        }
        // A child frame is usually detached by a script during the scan. The scan goes on without it.
        skippedFrames.push({ url: unit.url, reason: messageOf(error) });
      }
    }
    return { worlds, skippedFrames, close };
  } catch (error) {
    await close();
    throw error;
  }
}

// Checks every frame of the page. Reads only: nothing is scrolled, added or restyled on the page. The
// facts are collected in each frame's isolated world, so a page script cannot blind the scan.
// A failure in the main frame throws, because a scan that silently found nothing would look clean.
// A child frame that a script removes or recreates while the page is read leaves the picture incomplete. Then the
// whole page is read again, from a fresh list of frames, up to MAXIMUM_ATTEMPTS times. A frame that is gone from
// the new list is no longer part of the page. The retry stops early when the same frames are skipped for the same
// reasons twice in a row, because such a frame does not move: the page keeps a broken frame, and that is reported.
export async function collectFramesInPage(
  page: Page,
  frames: readonly Frame[],
  scripts: PageScripts,
): Promise<CollectedFrames> {
  const MAXIMUM_ATTEMPTS = 3;
  let framesToRead: readonly Frame[] = frames;
  let previousSkipKey: string | null = null;
  for (let attempt = 1; ; attempt++) {
    const opened = await openFrameWorlds(page, framesToRead, scripts);
    try {
      const units: CollectedUnit[] = [];
      const skippedFrames: CollectedSkippedFrame[] = [...opened.skippedFrames];
      for (const world of opened.worlds) {
        try {
          const evaluated = await world.session.send('Runtime.evaluate', {
            expression: `(${scripts.pageFacts})()`,
            contextId: world.contextId,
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
          units.push({
            frameId: world.frameId,
            url: world.url,
            origin: world.origin,
            isMainFrame: world.parentFrameId === null,
            factsJson: value,
          });
        } catch (error) {
          if (world.parentFrameId === null) {
            throw new Error('The main frame of the page could not be scanned', { cause: error });
          }
          // A child frame is usually detached by a script during the scan. The scan goes on without it.
          const reason = error instanceof Error ? error.message : String(error);
          skippedFrames.push({ url: world.url, reason });
        }
      }
      // The skipped frames are compared by their address and reason, because the frame ids change on every read.
      const skipKey = JSON.stringify(skippedFrames.map((skipped) => [skipped.url, skipped.reason]));
      const isLastAttempt = attempt === MAXIMUM_ATTEMPTS;
      if (skippedFrames.length === 0 || isLastAttempt || skipKey === previousSkipKey) {
        return { units, skippedFrames };
      }
      previousSkipKey = skipKey;
      framesToRead = page.frames();
    } finally {
      await opened.close();
    }
  }
}
