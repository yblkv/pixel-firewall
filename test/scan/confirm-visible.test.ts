import { describe, expect, it } from 'vitest';
import type { Box } from '../../src/core/finding.js';
import { isConfirmedVisible, type RescanSnapshot } from '../../src/scan/confirm-visible.js';

// The stop's window: the page shows 800 px from scroll position 1000.
const WINDOW = { scrollY: 1000, viewportHeight: 800 };
const SENTENCE = 'Our lamp is rated 9.8 out of 10 by experts.';
const PLACE: Box = { x: 40, y: 1200, width: 400, height: 20 };
const ITEM = { text: SENTENCE, box: PLACE };

function rescanWith(parts: Partial<RescanSnapshot>): RescanSnapshot {
  return { findings: [], renderedTexts: [], unverifiedBoxes: [], ...parts };
}

describe('isConfirmedVisible', () => {
  it('confirms a text that is rendered on the screen at its place and no longer flagged', () => {
    const rescan = rescanWith({ renderedTexts: [{ text: SENTENCE, box: PLACE }] });
    expect(isConfirmedVisible(ITEM, rescan, WINDOW)).toBe(true);
  });

  it('does not confirm a place that a text could not be judged at', () => {
    // The text is drawn here, but its picture was not judged (it moved). The reader may not see it at this place.
    const rescan = rescanWith({
      renderedTexts: [{ text: SENTENCE, box: PLACE }],
      unverifiedBoxes: [PLACE],
    });
    expect(isConfirmedVisible(ITEM, rescan, WINDOW)).toBe(false);
  });

  it('still confirms a text when the unjudged text is somewhere else on the screen', () => {
    const rescan = rescanWith({
      renderedTexts: [{ text: SENTENCE, box: PLACE }],
      unverifiedBoxes: [{ x: 40, y: 1400, width: 400, height: 20 }],
    });
    expect(isConfirmedVisible(ITEM, rescan, WINDOW)).toBe(true);
  });

  it('does not confirm a text that was removed while the page was scrolled', () => {
    // The scan reports nothing here. That alone is not proof that the reader sees the text.
    expect(isConfirmedVisible(ITEM, rescanWith({}), WINDOW)).toBe(false);
  });

  it('does not confirm a text that was replaced by different text', () => {
    const rescan = rescanWith({
      renderedTexts: [{ text: 'Something else entirely.', box: PLACE }],
    });
    expect(isConfirmedVisible(ITEM, rescan, WINDOW)).toBe(false);
  });

  it('does not confirm a text that another scan finding still flags at its place', () => {
    const rescan = rescanWith({
      findings: [{ text: SENTENCE, box: PLACE }],
      renderedTexts: [{ text: SENTENCE, box: PLACE }],
    });
    expect(isConfirmedVisible(ITEM, rescan, WINDOW)).toBe(false);
  });

  it('does not confirm a text whose rendered copy lies outside the window', () => {
    const below: Box = { ...PLACE, y: 2000 };
    const rescan = rescanWith({ renderedTexts: [{ text: SENTENCE, box: below }] });
    expect(isConfirmedVisible({ text: SENTENCE, box: below }, rescan, WINDOW)).toBe(false);
    // The text is rendered inside the window, but not at the item's place.
    const elsewhere: Box = { ...PLACE, x: 800 };
    const elsewhereRescan = rescanWith({ renderedTexts: [{ text: SENTENCE, box: elsewhere }] });
    expect(isConfirmedVisible(ITEM, elsewhereRescan, WINDOW)).toBe(false);
  });

  it('matches a text that was merged from several text nodes, ignoring whitespace changes', () => {
    const rescan = rescanWith({
      renderedTexts: [
        { text: 'Our lamp is rated', box: PLACE },
        { text: '9.8 out of 10 by   experts.', box: PLACE },
      ],
    });
    expect(isConfirmedVisible(ITEM, rescan, WINDOW)).toBe(true);
  });

  it('keeps a text whose finding is still there even when another text is also rendered', () => {
    // A finding that merged a shorter piece of the same text still flags it.
    const rescan = rescanWith({
      findings: [{ text: 'rated 9.8', box: PLACE }],
      renderedTexts: [{ text: SENTENCE, box: PLACE }],
    });
    expect(isConfirmedVisible(ITEM, rescan, WINDOW)).toBe(false);
  });

  it('never confirms an empty text', () => {
    const rescan = rescanWith({ renderedTexts: [{ text: '   ', box: PLACE }] });
    expect(isConfirmedVisible({ text: '  ', box: PLACE }, rescan, WINDOW)).toBe(false);
  });
});
