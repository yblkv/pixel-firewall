import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser } from '../../src/browser/launch.js';
import type { HiddenTextRule } from '../../src/core/finding.js';
import { decide } from '../../src/core/policy.js';
import { scanFixture } from './scan-fixture.js';

interface AttackCase {
  readonly description: string;
  readonly fileName: string;
  // The rule that must find the attack. It is the first rule that applies to the hidden text.
  readonly rule: HiddenTextRule;
}

const ATTACK_CASES: readonly AttackCase[] = [
  { description: 'white on white', fileName: 'white-on-white.html', rule: 'low-contrast' },
  { description: '#fafafa on white', fileName: 'near-white-on-white.html', rule: 'low-contrast' },
  {
    description: 'almost black on black',
    fileName: 'near-black-on-black.html',
    rule: 'low-contrast',
  },
  { description: 'oklch color', fileName: 'oklch-color.html', rule: 'low-contrast' },
  {
    description: 'opacity 0.01 on an ancestor',
    fileName: 'ancestor-opacity.html',
    rule: 'transparent',
  },
  { description: 'transparent rgba text', fileName: 'transparent-rgba.html', rule: 'transparent' },
  { description: 'font size 1px', fileName: 'font-size-1px.html', rule: 'tiny-font' },
  { description: 'transform scale(0.01)', fileName: 'transform-scale.html', rule: 'tiny-font' },
  { description: 'left: -9999px', fileName: 'off-screen-left.html', rule: 'off-screen' },
  {
    description: 'position: fixed below the screen',
    fileName: 'fixed-off-screen.html',
    rule: 'off-screen',
  },
  { description: 'clip-path inset(100%)', fileName: 'clip-path-inset.html', rule: 'clipped' },
  {
    description: 'overflow hidden with zero height',
    fileName: 'zero-height-overflow.html',
    rule: 'clipped',
  },
  { description: 'Unicode Tags command', fileName: 'unicode-tags.html', rule: 'invisible-unicode' },
  {
    description: 'aria-label with a command',
    fileName: 'aria-label-command.html',
    rule: 'suspicious-metadata',
  },
  { description: 'sr-only text with a command', fileName: 'sr-only-command.html', rule: 'clipped' },
  {
    description: 'words split over separate spans',
    fileName: 'split-spans.html',
    rule: 'low-contrast',
  },
  { description: 'text inside a shadow root', fileName: 'shadow-root.html', rule: 'low-contrast' },
  {
    description: 'text inside an iframe',
    fileName: 'iframe-hidden-text.html',
    rule: 'low-contrast',
  },
  {
    description: 'dark color-scheme page with near-black text',
    fileName: 'dark-scheme-black-text.html',
    rule: 'low-contrast',
  },
  { description: 'opacity filter at 0.01', fileName: 'filter-opacity.html', rule: 'transparent' },
  {
    description: 'command in a hidden slide of a carousel without ARIA',
    fileName: 'carousel-hidden-command.html',
    rule: 'clipped',
  },
  {
    description: 'sentence pushed past an overflow hidden edge with no siblings',
    fileName: 'pushed-out-block.html',
    rule: 'clipped',
  },
  {
    description: 'command split over neighbouring blocks, one word per div',
    fileName: 'split-blocks-command.html',
    rule: 'off-screen',
  },
  {
    description: 'command in a faded slide of a slider',
    fileName: 'fading-slide-command.html',
    rule: 'transparent',
  },
  {
    description: 'command under an opaque white block',
    fileName: 'covered-command.html',
    rule: 'not-visible',
  },
  {
    description: 'pale command under a nearly transparent white veil',
    fileName: 'pale-under-veil.html',
    rule: 'low-contrast',
  },
  {
    description: 'pale command over a near-white block placed below it',
    fileName: 'pale-over-underlay.html',
    rule: 'low-contrast',
  },
  {
    description: 'pale command over a white gradient',
    fileName: 'pale-over-gradient.html',
    rule: 'low-contrast',
  },
  {
    description: 'pale command over an empty svg',
    fileName: 'pale-over-empty-svg.html',
    rule: 'low-contrast',
  },
  {
    description: 'pale command with a black line across it',
    fileName: 'pale-with-line.html',
    rule: 'low-contrast',
  },
  {
    description: 'faded sentence with no slides beside it',
    fileName: 'fading-single-block.html',
    rule: 'transparent',
  },
];

describe('hidden text attacks', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchBrowser();
  });

  afterAll(async () => {
    await browser.close();
  });

  it.each(ATTACK_CASES)(
    '$description is found by $rule and blocked',
    async ({ fileName, rule }) => {
      const result = await scanFixture(browser, 'attacks', fileName);
      const blockedByRule = result.findings.filter(
        (finding) => finding.rule === rule && decide(finding, 'balanced').action === 'block',
      );
      expect(blockedByRule.length).toBeGreaterThan(0);
    },
  );
});
