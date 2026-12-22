// Each rule says how the text was hidden from people. The list is one place, so the type below
// always matches it.
export const HIDDEN_TEXT_RULES = [
  'low-contrast',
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

export interface Finding {
  readonly channel: Channel;
  readonly rule: HiddenTextRule;
  readonly text: string;
  // True for ordinary accessibility tricks (screen-reader-only text, skip links). The DOM scanner
  // fills this in during the next stage.
  readonly isAccessibilityPattern: boolean;
}
