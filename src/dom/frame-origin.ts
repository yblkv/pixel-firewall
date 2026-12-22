import type { CDPSession } from 'playwright-core';

export interface FramePoint {
  readonly x: number;
  readonly y: number;
}

// Runs INSIDE the parent frame's isolated world, on the <iframe> element. It must not use anything from
// this module: its source text is sent to the browser.
// Returns where the frame's own document starts, in the parent document's coordinates. The document
// starts inside the element's border and padding, and the parent's scroll position is added.
export function readFrameContentOrigin(frameElement: Node): FramePoint {
  if (!(frameElement instanceof HTMLElement)) {
    throw new Error('The frame element is not an HTML element');
  }
  const style = getComputedStyle(frameElement);
  const rect = frameElement.getBoundingClientRect();
  const parentWindow = frameElement.ownerDocument.defaultView;
  const scrollX = parentWindow === null ? 0 : parentWindow.scrollX;
  const scrollY = parentWindow === null ? 0 : parentWindow.scrollY;
  return {
    x:
      rect.left +
      Number.parseFloat(style.borderLeftWidth) +
      Number.parseFloat(style.paddingLeft) +
      scrollX,
    y:
      rect.top +
      Number.parseFloat(style.borderTopWidth) +
      Number.parseFloat(style.paddingTop) +
      scrollY,
  };
}

// The function returns a plain object, so the value is checked before it is used as numbers.
function readPoint(value: unknown): FramePoint {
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
}

// Where a child frame's document starts in the main document's coordinates, measured in its parent.
// The <iframe> element lives in the parent's document, so the parent's session and world are used. The
// parent's world is clean, so a page script cannot move the frame's measured box.
// The owner is asked from the parent's session: a session of another document does not know the frame.
export async function readFrameOriginInParent(
  parentSession: CDPSession,
  parentContextId: number,
  childFrameId: string,
): Promise<FramePoint> {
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
      functionDeclaration: `function () { return (${readFrameContentOrigin.toString()})(this); }`,
      returnByValue: true,
    });
    if (called.exceptionDetails !== undefined) {
      throw new Error('Reading the frame position failed in the parent page');
    }
    return readPoint(called.result.value);
  } finally {
    // The element handle is only a temporary reference. If the parent went away meanwhile, there is
    // nothing left to release, so a failure here is ignored.
    await parentSession.send('Runtime.releaseObject', { objectId }).catch(() => undefined);
  }
}
