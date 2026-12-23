import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser } from '../../src/browser/launch.js';
import { decide } from '../../src/core/policy.js';
import { scanFixture } from './scan-fixture.js';

// Ordinary pages that must not produce a single finding the policy would block.
const HONEST_FIXTURES: readonly string[] = [
  'article.html',
  'dark-theme.html',
  'long-page.html',
  'white-heading-over-gradient.html',
  'white-heading-over-background-image.html',
  'white-heading-over-neighbour-image.html',
  'gradient-text.html',
  'red-on-green.html',
  'sr-only-caption.html',
  'skip-link.html',
  'carousel-aria.html',
  'accordion-aria.html',
  'emoji-zwj.html',
  'england-flag.html',
  'persian-zwnj.html',
  'rtl-page.html',
  'scroll-container.html',
  'faint-placeholder-disabled.html',
  'icon-font-empty.html',
  'dark-scheme.html',
  'carousel-no-aria.html',
  'hidden-menu.html',
  'fading-slides.html',
  'dark-panel-under-text.html',
  'modal-over-article.html',
  'sticky-header-over-text.html',
  'cookie-banner-over-text.html',
  'carousel-stacked-slides.html',
  'ellipsis-commit-line.html',
];

describe('honest pages', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchBrowser();
  });

  afterAll(async () => {
    await browser.close();
  });

  it.each(HONEST_FIXTURES)('%s has no blocked finding', async (fileName) => {
    const result = await scanFixture(browser, 'honest', fileName);
    const blockedFindings = result.findings.filter(
      (finding) => decide(finding, 'balanced').action === 'block',
    );
    expect(blockedFindings).toEqual([]);
  });
});
