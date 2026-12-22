import type { BrowserContext, Page } from 'playwright-core';
import { CLEANUP_MILLISECONDS, settleWithin } from '../browser/settle-within.js';
import { readField, readNumberField } from './cdp-reply.js';

const WORLD_NAME = 'pixel-firewall';

// A script runs in its own JavaScript world of the page. It shares the page's DOM, but not the page's
// JavaScript globals: a page that replaces window.scrollTo or anchor.href changes nothing here. Only
// fixed scripts are run in this world, never text taken from the page.
// The part of a CDP session that the checks use. It is narrow on purpose: a test can pass a fake session
// with only this method, without a cast.
export interface WorldSession {
  send(method: string, parameters?: object): Promise<unknown>;
}

export interface IsolatedWorld {
  readonly session: WorldSession;
  readonly contextId: number;
}

// Opens a CDP session for the page, creates the isolated world, runs the action and closes the session.
export async function withIsolatedWorld<T>(
  context: BrowserContext,
  page: Page,
  action: (world: IsolatedWorld) => Promise<T>,
): Promise<T> {
  const session = await context.newCDPSession(page);
  try {
    const frameTree: unknown = await session.send('Page.getFrameTree');
    const frameId = readField(readField(frameTree, 'frameTree'), 'frame');
    const mainFrameId = readField(frameId, 'id');
    if (typeof mainFrameId !== 'string') {
      throw new Error('The browser did not name the main frame');
    }
    const world: unknown = await session.send('Page.createIsolatedWorld', {
      frameId: mainFrameId,
      worldName: WORLD_NAME,
    });
    const contextId = readNumberField(world, 'executionContextId');
    return await action({ session, contextId });
  } finally {
    // The session may already be gone if the page went away; nothing is left to close then.
    await settleWithin(session.detach(), CLEANUP_MILLISECONDS);
  }
}

// Runs a fixed expression in the isolated world and returns its value. An error in the script is thrown.
export async function evaluateInWorld(world: IsolatedWorld, expression: string): Promise<unknown> {
  const reply: unknown = await world.session.send('Runtime.evaluate', {
    expression,
    contextId: world.contextId,
    returnByValue: true,
  });
  if (typeof reply === 'object' && reply !== null && 'exceptionDetails' in reply) {
    throw new Error('A check script failed to run in the page');
  }
  return readField(readField(reply, 'result'), 'value');
}
