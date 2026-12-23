import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser } from '../../src/browser/launch.js';
import { scanFixture } from './scan-fixture.js';

describe('honest text of many shapes on a gradient', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchBrowser();
  });

  afterAll(async () => {
    await browser.close();
  });

  it('shows every honest text, with no finding and no text left unchecked', async () => {
    const result = await scanFixture(browser, 'honest', 'typography-on-gradient.html');
    expect(result.findings.map((finding) => [finding.rule, finding.text])).toEqual([]);
    expect(result.movingTextCount).toBe(0);
  });
});
