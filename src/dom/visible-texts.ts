import { normalizeText } from '../injection/normalize.js';

// The texts of the page that a person can see: every text read from the page, except the texts that the
// hiding rules flagged. Both lists are compared after normalizing, so a leading space that a line break adds
// to a text does not make a hidden text look visible.
export function visibleTextsOf(
  pageTexts: readonly string[],
  hiddenTexts: readonly string[],
): string[] {
  const hidden = new Set(hiddenTexts.map((text) => normalizeText(text)));
  return pageTexts.filter((text) => !hidden.has(normalizeText(text)));
}
