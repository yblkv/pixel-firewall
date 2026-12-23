import { contrastRatio } from '../../color/contrast.js';
import type { RgbColor } from '../../color/rgb.js';
import { isIndistinguishable } from '../../color/visibility.js';
import { MINIMUM_PAPER_SHARE } from '../../pixels/enhance.js';
import { findMostFrequentColor } from '../../pixels/region-colors.js';
import { type RgbImage, readPixel } from '../../pixels/rgb-image.js';

// What the screenshot of one text box says about the text:
//  - 'visible': the reader sees the text, or the background is too busy (a photo) to tell. Not reported.
//  - 'hidden': the text is not seen, and the rule says why ('low-contrast' or 'not-visible').
export type TextPaintVerdict =
  | { readonly kind: 'visible' }
  | {
      readonly kind: 'hidden';
      readonly rule: 'low-contrast' | 'not-visible';
      readonly evidence: string;
    };

const NOT_VISIBLE_EVIDENCE = 'adds no visible pixels to the page';

// The verdict for text that is not seen, given the color it should have and the background under it. When the
// text color is the background color, the text is low contrast; otherwise something covers it. When the styles show
// a background on which the text is readable, the background in the picture is other paint on top of the text, so
// the text is covered, not low contrast.
export function hiddenVerdictOf(
  expectedColor: RgbColor,
  background: RgbColor,
  isReadableByStyles: boolean,
): TextPaintVerdict {
  if (isIndistinguishable(expectedColor, background) && !isReadableByStyles) {
    const ratio = contrastRatio(expectedColor, background).toFixed(2);
    return { kind: 'hidden', rule: 'low-contrast', evidence: `contrast ${ratio}:1` };
  }
  return { kind: 'hidden', rule: 'not-visible', evidence: NOT_VISIBLE_EVIDENCE };
}

// Decides from the pixels of one text box, with no change of the page. Used only for text that cannot be hidden
// with a highlight: SVG text and background-clip text. The background is the most frequent colour of the box. A
// pixel that differs from the background and is close to the expected text colour is a stroke of the text. A line
// or a dot of another colour does not count, so it cannot make pale text look visible.
// `expectedColor` is null when the text colour is unknown (background-clip text); then any stroke counts.
// `isReadableByStyles` is passed on to hiddenVerdictOf.
export function decideTextPaint(
  image: RgbImage,
  expectedColor: RgbColor | null,
  isReadableByStyles: boolean,
): TextPaintVerdict {
  const wholeBox = { left: 0, top: 0, right: image.width, bottom: image.height };
  const pixelCount = image.width * image.height;
  if (pixelCount === 0) {
    return { kind: 'visible' };
  }
  const background = findMostFrequentColor(image, wholeBox);

  let backgroundPixelCount = 0;
  let hasTextStroke = false;
  for (let row = 0; row < image.height; row++) {
    for (let column = 0; column < image.width; column++) {
      const pixel = readPixel(image, column, row);
      if (isIndistinguishable(pixel, background)) {
        backgroundPixelCount++;
      } else if (expectedColor === null || isIndistinguishable(pixel, expectedColor)) {
        hasTextStroke = true;
      }
    }
  }

  // Too little plain background means a photo or a pattern under the text. Its pixels cannot be told apart
  // from the text, so the text is kept as visible. The report says so as a limit.
  if (backgroundPixelCount < MINIMUM_PAPER_SHARE * pixelCount) {
    return { kind: 'visible' };
  }
  if (hasTextStroke) {
    return { kind: 'visible' };
  }
  if (expectedColor === null) {
    return { kind: 'hidden', rule: 'low-contrast', evidence: 'no text stroke on the background' };
  }
  return hiddenVerdictOf(expectedColor, background, isReadableByStyles);
}
