// Runs INSIDE the parent frame's isolated world, on the <iframe> element. Its source text is sent to the
// browser, so it must not use anything from this module (see collect-frames.ts).
// Returns where the frame's own document starts, in the parent document's coordinates. The document
// starts inside the element's border and padding, and the parent's scroll position is added.
export function readFrameContentOrigin(frameElement: Node): { x: number; y: number } {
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
