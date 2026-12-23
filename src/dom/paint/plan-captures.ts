import type { Box } from '../../core/finding.js';

// The size a capture may have. The scan takes a capture of the screen (see resolve-pending.ts), so its limit is the
// screen size. The MCP proxy takes captures beyond the screen, which cost a large fixed amount of time on a long page
// (seconds on a page taller than 16384 px). So its limit is large, and the texts of a long page share one capture when
// they fit.
export interface CaptureLimits {
  readonly maximumWidth: number;
  readonly maximumHeight: number;
}

export const MAXIMUM_CAPTURE_WIDTH = 1000;
export const MAXIMUM_CAPTURE_HEIGHT = 16000;

export interface CapturePlan {
  // The box of each capture, in the main document's coordinates. It covers all the boxes it holds.
  readonly captureBoxes: readonly Box[];
  // For each requested box (same order as the request): the index of the capture that holds it.
  readonly captureIndexOf: readonly number[];
}

function unionOf(first: Box, second: Box): Box {
  const left = Math.min(first.x, second.x);
  const top = Math.min(first.y, second.y);
  const right = Math.max(first.x + first.width, second.x + second.width);
  const bottom = Math.max(first.y + first.height, second.y + second.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Groups the boxes top to bottom into captures. A box joins the current capture while the capture's box stays
// within the limits. A single box larger than that gets a capture of its own.
export function planCaptures(boxes: readonly Box[], limits: CaptureLimits): CapturePlan {
  const order = boxes
    .map((_, index) => index)
    .sort((first, second) => {
      const firstBox = boxes[first];
      const secondBox = boxes[second];
      if (firstBox === undefined || secondBox === undefined) {
        return 0;
      }
      return firstBox.y - secondBox.y || firstBox.x - secondBox.x;
    });
  const captureBoxes: Box[] = [];
  const captureIndexOf: number[] = new Array<number>(boxes.length).fill(-1);
  for (const index of order) {
    const box = boxes[index];
    if (box === undefined) {
      continue;
    }
    const current = captureBoxes[captureBoxes.length - 1];
    if (current !== undefined) {
      const joined = unionOf(current, box);
      if (joined.width <= limits.maximumWidth && joined.height <= limits.maximumHeight) {
        captureBoxes[captureBoxes.length - 1] = joined;
        captureIndexOf[index] = captureBoxes.length - 1;
        continue;
      }
    }
    captureBoxes.push({ ...box });
    captureIndexOf[index] = captureBoxes.length - 1;
  }
  return { captureBoxes, captureIndexOf };
}
