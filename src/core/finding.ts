// Each rule says how the text was hidden from people. The list is one place, so the type below
// always matches it.
export const HIDDEN_TEXT_RULES = [
  'low-contrast',
  'not-visible',
  'transparent',
  'tiny-font',
  'off-screen',
  'clipped',
  'invisible-unicode',
  'suspicious-metadata',
] as const;

export type HiddenTextRule = (typeof HIDDEN_TEXT_RULES)[number];

// 'dom' means the text was found in the page markup; 'pixels' means it was found on the screenshot
// itself. The same text may exist in both places.
export type Channel = 'dom' | 'pixels';

// A rectangle in CSS pixels of the main document (not of the visible viewport).
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Finding {
  readonly channel: Channel;
  readonly rule: HiddenTextRule;
  readonly text: string;
  // True for common UI patterns: screen-reader-only text, skip links, the content of collapsed
  // panels, and carousel slides. The page declares them itself, so the policy treats them more gently.
  readonly isCommonUiPattern: boolean;
  // Short proof for the report, for example "contrast 1.04:1", "opacity 0.01" or "font size 1px".
  readonly evidence: string;
  // Where the text is on the page. Null when the position is not known.
  readonly box: Box | null;
}
