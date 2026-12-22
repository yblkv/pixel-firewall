import type { CDPSession } from 'playwright-core';
import { collectPageFacts } from './collector.js';

// Only a label for DevTools. It does not change what the world can see.
const FACTS_WORLD_NAME = 'pixel-firewall-facts';

// Creates a JavaScript world for one frame and returns its execution context id. The world shares the
// frame's DOM, but it has its own built-in objects (JSON, Array, getComputedStyle, ...). Page scripts
// replace built-ins only in the page's own world, so the scan does not see those replacements.
export async function createFrameWorld(session: CDPSession, frameId: string): Promise<number> {
  const world = await session.send('Page.createIsolatedWorld', {
    frameId,
    worldName: FACTS_WORLD_NAME,
  });
  return world.executionContextId;
}

// Describes a script error in one line, for the skipped-frame report.
function describeException(details: {
  text: string;
  exception?: { description?: string };
}): string {
  return details.exception?.description ?? details.text;
}

// Runs the collector in a frame's world and returns the JSON text it produced. A script error or a
// result of another type throws, so a failure is never mistaken for an empty page.
export async function collectFrameFactsJson(
  session: CDPSession,
  contextId: number,
): Promise<string> {
  // The collector's source is sent as text, so it must be self-contained (see collector.ts).
  const evaluated = await session.send('Runtime.evaluate', {
    expression: `(${collectPageFacts})()`,
    contextId,
    returnByValue: true,
  });
  if (evaluated.exceptionDetails !== undefined) {
    throw new Error(
      `The page facts script failed: ${describeException(evaluated.exceptionDetails)}`,
    );
  }
  // The protocol types the value as any. It is checked here, before it is used as text.
  const value: unknown = evaluated.result.value;
  if (typeof value !== 'string') {
    throw new Error('The page facts script did not return text');
  }
  return value;
}
