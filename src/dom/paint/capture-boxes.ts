import type { CDPSession } from 'playwright-core';
import type { Box } from '../../core/finding.js';

// The part of the main document that is on the screen now, in its CSS pixels.
export interface CaptureViewport {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

// True when the whole box is inside the screen. Such a box is taken as it is shown.
export function isBoxOnScreen(box: Box, viewport: CaptureViewport): boolean {
  return (
    box.x >= viewport.x &&
    box.y >= viewport.y &&
    box.x + box.width <= viewport.x + viewport.width &&
    box.y + box.height <= viewport.y + viewport.height
  );
}

// Takes one PNG per box, as base64 text. The box is in the main document's coordinates. A box that is on the screen
// is taken as it is shown. A box outside the screen is taken beyond the viewport, which is slower, so the page is not
// scrolled for it here (the scan scrolls to a text before it asks for its picture, see probe-page.ts).
//
// Like the collector, this function is self-contained: the Playwright MCP proxy sends its source text into
// the server process, where no module of this package exists. So it uses no imported value. The proxy also sends
// isBoxOnScreen, which this function uses.
export async function captureBoxImages(
  session: CDPSession,
  boxes: readonly Box[],
  viewport: CaptureViewport,
): Promise<string[]> {
  const images: string[] = [];
  for (const box of boxes) {
    const isOnScreen = isBoxOnScreen(box, viewport);
    const shot = await session.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 },
      ...(isOnScreen ? {} : { captureBeyondViewport: true }),
    });
    images.push(shot.data);
  }
  return images;
}
