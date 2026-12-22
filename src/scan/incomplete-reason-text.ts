import type { IncompleteReason } from './scan-types.js';

// Sentences for people. The codes stay in the JSON output; these texts are for the terminal and the X-ray.
export const INCOMPLETE_REASON_TEXT: Readonly<Record<IncompleteReason, string>> = {
  truncated: 'The page has more text than the check reads. The rest was not checked.',
  'skipped-frames': 'Some frames could not be checked. Their text was not checked.',
  'time-limit': 'The time limit was reached before the check finished.',
  'ocr-not-finished': 'Reading the text on the screenshot did not finish in time.',
  'height-limit': 'The page is taller than the checked height. The part below was not checked.',
  'page-changed':
    'The page opened another page while it was checked. The result is about the part read before the change.',
};
