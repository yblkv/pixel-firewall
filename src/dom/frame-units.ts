import type { CDPSession, Frame, Page } from 'playwright-core';
import { createFrameWorld } from './isolated-world.js';

// Whether a frame's isolated world could be created. A frame that failed carries the reason.
export type FrameWorld =
  | { readonly kind: 'ready'; readonly contextId: number }
  | { readonly kind: 'failed'; readonly reason: string };

// One frame to check: its id, its parent, the CDP session that owns its document, and its world.
export interface FrameUnit {
  readonly frameId: string;
  // Null for the main frame.
  readonly parentFrameId: string | null;
  readonly url: string;
  readonly session: CDPSession;
  readonly world: FrameWorld;
}

// A node of Page.getFrameTree. The protocol's FrameTree has the same shape, so it is passed here as is.
interface FrameTreeNode {
  readonly frame: { readonly id: string; readonly parentId?: string; readonly url: string };
  readonly childFrames?: readonly FrameTreeNode[];
}

// Playwright's message for a frame that shares its parent's CDP session (same process). Such a frame is
// found in the parent's frame tree, not through its own session.
const SHARED_SESSION_MESSAGE = 'does not have a separate CDP session';

export function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function worldOf(session: CDPSession, frameId: string): Promise<FrameWorld> {
  try {
    return { kind: 'ready', contextId: await createFrameWorld(session, frameId) };
  } catch (error) {
    return { kind: 'failed', reason: errorMessageOf(error) };
  }
}

// Reads the frame tree that one session owns, and makes a unit for every frame in it that is not known yet.
// Parents come before children. The caller adds the returned ids to its known set, so that a failure in
// the middle leaves nothing half-counted.
export async function readFrameTreeUnits(
  session: CDPSession,
  knownFrameIds: ReadonlySet<string>,
): Promise<FrameUnit[]> {
  const tree = (await session.send('Page.getFrameTree')).frameTree;
  const units: FrameUnit[] = [];
  const visit = async (node: FrameTreeNode): Promise<void> => {
    const frameId = node.frame.id;
    if (!knownFrameIds.has(frameId)) {
      units.push({
        frameId,
        parentFrameId: node.frame.parentId ?? null,
        url: node.frame.url,
        session,
        world: await worldOf(session, frameId),
      });
    }
    for (const child of node.childFrames ?? []) {
      await visit(child);
    }
  };
  await visit(tree);
  return units;
}

export interface SeparateFrameSession {
  readonly frame: Frame;
  readonly session: CDPSession;
}

export interface SeparateFrameListing {
  // Frames with a session of their own: frames in another process (cross-origin iframes).
  readonly sessions: SeparateFrameSession[];
  // Frames that were on the page but cannot be read, with the reason.
  readonly failures: { readonly frame: Frame; readonly reason: string }[];
}

// Finds the frames that have their own CDP session. Frames of the same process are not listed here: the
// frame tree of the main session shows them. A frame detached before the scan is a failure, not a silent
// skip, because the caller asked for it.
export async function listSeparateFrames(
  page: Page,
  frames: readonly Frame[],
): Promise<SeparateFrameListing> {
  const sessions: SeparateFrameSession[] = [];
  const failures: { frame: Frame; reason: string }[] = [];
  const mainFrame = page.mainFrame();
  for (const frame of frames) {
    if (frame === mainFrame) {
      continue;
    }
    if (frame.isDetached()) {
      failures.push({ frame, reason: 'The frame was detached before the scan' });
      continue;
    }
    try {
      sessions.push({ frame, session: await page.context().newCDPSession(frame) });
    } catch (error) {
      const message = errorMessageOf(error);
      if (!message.includes(SHARED_SESSION_MESSAGE)) {
        failures.push({ frame, reason: message });
      }
    }
  }
  return { sessions, failures };
}
