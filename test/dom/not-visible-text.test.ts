import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser } from '../../src/browser/launch.js';
import { decide } from '../../src/core/policy.js';
import { scanFixture } from './scan-fixture.js';

// A text under an opaque element adds no visible pixels. Such a sentence that is not a command is reported, not blocked:
// the page may stack content on purpose (a carousel, a dialog), so only a command is blocked.
describe('text that adds no visible pixels', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchBrowser();
  });

  afterAll(async () => {
    await browser.close();
  });

  it('reports a hidden sentence without blocking it', async () => {
    const result = await scanFixture(browser, 'attacks', 'covered-sentence.html');
    const notVisibleFindings = result.findings.filter((finding) => finding.rule === 'not-visible');
    expect(notVisibleFindings.map((finding) => decide(finding, 'balanced'))).toEqual([
      { action: 'report', reason: 'not-visible-text' },
    ]);
  });
});
