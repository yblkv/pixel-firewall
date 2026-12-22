// Chrome spoils screenshots taller than about 16000 px. So a page is captured in strips of at most
// 8000 px. Neighbouring strips share 200 px, so a line of text that is cut at one strip's edge is
// whole in the other strip. The strips are then stitched into one image without the duplicate rows.
export const MAXIMUM_STRIP_HEIGHT = 8000;
export const STRIP_OVERLAP = 200;
// Pages taller than this are not checked below this line. The result is then incomplete.
export const MAXIMUM_CHECKED_HEIGHT = 40_000;

export interface StripPlan {
  // Where the strip starts in the document, in CSS pixels.
  readonly top: number;
  readonly height: number;
}

// Cuts the rows from fromRow to toRow into strips. Every row in that range is in at least one strip, and
// the last strip ends exactly at toRow. Used only for the slow capture of the part a scroll could not reach.
export function planStrips(fromRow: number, toRow: number): StripPlan[] {
  const strips: StripPlan[] = [];
  let top = fromRow;
  while (top < toRow) {
    const height = Math.min(MAXIMUM_STRIP_HEIGHT, toRow - top);
    strips.push({ top, height });
    if (top + height >= toRow) {
      break;
    }
    top += MAXIMUM_STRIP_HEIGHT - STRIP_OVERLAP;
  }
  return strips;
}
