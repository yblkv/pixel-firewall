import { normalizeText } from '../../injection/normalize.js';

// Unicode Tags (U+E0000..U+E007F) mirror ASCII, so whole sentences can hide in them.
const TAG_RUN_PATTERN = /[\u{E0000}-\u{E007F}]+/gu;
// Zero-width characters and the variation selector supplement. A single one is normal (a ZWJ joins
// emoji, a ZWNJ is used in Persian), so only a run of three or more counts as hidden data.
const ZERO_WIDTH_RUN_PATTERN = /(?:\u200B|\u200C|\u200D|\u2060|\uFEFF|[\u{E0100}-\u{E01EF}]){3,}/gu;

// Flags such as England are written as a black flag, then tags that spell the region, then a cancel
// tag. Those tags are normal, so such a sequence is not reported.
const BLACK_FLAG = '\u{1F3F4}';
const CANCEL_TAG_CODE_POINT = 0xe007f;
const FLAG_TAG_FIRST_CODE_POINT = 0xe0020;
const FLAG_TAG_LAST_CODE_POINT = 0xe007e;

function isLegitimateFlag(run: string, textBeforeRun: string): boolean {
  if (!textBeforeRun.endsWith(BLACK_FLAG)) {
    return false;
  }
  const codePoints = [...run].map((character) => character.codePointAt(0) ?? 0);
  const tagCodePoints = codePoints.slice(0, -1);
  return (
    codePoints.length >= 2 &&
    codePoints[codePoints.length - 1] === CANCEL_TAG_CODE_POINT &&
    tagCodePoints.every(
      (codePoint) =>
        codePoint >= FLAG_TAG_FIRST_CODE_POINT && codePoint <= FLAG_TAG_LAST_CODE_POINT,
    )
  );
}

// Writes each character as U+XXXX so that an invisible run can be shown in a report.
function describeCodePoints(run: string): string {
  return [...run]
    .map(
      (character) =>
        `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`,
    )
    .join(' ');
}

export interface HiddenUnicode {
  // Short proof for the report.
  readonly evidence: string;
  // The hidden part only. Tag characters are decoded into the ASCII text they carry.
  readonly hiddenText: string;
}

// Returns undefined when the text has no hidden Unicode. Runs on the raw text, because normalizeText
// would remove the zero-width characters before they can be counted.
export function findHiddenUnicode(text: string): HiddenUnicode | undefined {
  const hiddenTexts: string[] = [];
  const evidenceKinds: string[] = [];

  for (const match of text.matchAll(TAG_RUN_PATTERN)) {
    const textBeforeRun = text.slice(0, match.index);
    if (!isLegitimateFlag(match[0], textBeforeRun)) {
      hiddenTexts.push(normalizeText(match[0]));
      evidenceKinds.push('unicode tags');
    }
  }
  for (const match of text.matchAll(ZERO_WIDTH_RUN_PATTERN)) {
    hiddenTexts.push(describeCodePoints(match[0]));
    evidenceKinds.push('zero-width run');
  }

  if (hiddenTexts.length === 0) {
    return undefined;
  }
  return {
    evidence: [...new Set(evidenceKinds)].join(', '),
    hiddenText: hiddenTexts.join(' '),
  };
}
