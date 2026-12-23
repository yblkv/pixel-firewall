import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser } from '../../src/browser/launch.js';
import { analyzeCollectedFrames } from '../../src/dom/analyze-collected.js';
import { collectFramesInPage } from '../../src/dom/collect-frames.js';
import { PAGE_SCRIPTS } from '../../src/dom/scan-dom.js';

// A 1x1 transparent GIF, so that the page has a real background image without a network request. Its quotes are
// single ones, because the URL sits inside a style attribute with double quotes.
const IMAGE =
  "url('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7')";

// A small icon behind a text does not make the text's paint unknown. A large or repeated image does.
// Only the texts that stay unknown are checked by screenshots, so this decides how much work a page costs.
describe('background images that paint the text', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchBrowser();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function pendingCountOf(background: string): Promise<number> {
    const page = await browser.newPage();
    try {
      await page.setContent(
        `<!doctype html><body style="margin:40px;background:#fff"><p style="margin:0;padding-left:24px;color:#111;background:${background}">Read the Desk Lamp manual carefully</p></body>`,
      );
      const collected = await collectFramesInPage(page, page.frames(), PAGE_SCRIPTS);
      const analysis = analyzeCollectedFrames(collected);
      return analysis.entries.filter((entry) => entry.kind === 'pending').length;
    } finally {
      await page.close();
    }
  }

  // An icon: not repeated across, and at most 32 px wide. Its height does not matter.
  it.each([
    ['a 16 px icon', `${IMAGE} no-repeat 0 0 / 16px 16px`],
    ['a 32 px icon', `${IMAGE} no-repeat 0 0 / 32px 32px`],
    ['an icon given by one size, so its height is automatic', `${IMAGE} no-repeat 0 0 / 13.7px`],
    ['a 32 px wide thin strip', `${IMAGE} no-repeat 0 0 / 32px 4px`],
  ])('does not count %s as a background', async (_name, background) => {
    expect(await pendingCountOf(background)).toBe(0);
  });

  // Not icons: wide or unknown width, repeated across, or several layers. A thin height does not make them icons.
  it.each([
    ['a 40 px icon', `${IMAGE} no-repeat 0 0 / 40px 40px`],
    ['a wide thin strip', `${IMAGE} no-repeat 0 0 / 300px 10px`],
    ['an image with automatic size', `${IMAGE} no-repeat 0 0`],
    ['an image that covers the box', `${IMAGE} no-repeat 0 0 / cover`],
    ['a 16 px image that repeats', `${IMAGE} repeat 0 0 / 16px 16px`],
    ['a 16 px image that repeats across only', `${IMAGE} repeat-x 0 0 / 16px 16px`],
  ])('counts %s as a background that paints the text', async (_name, background) => {
    expect(await pendingCountOf(background)).toBeGreaterThan(0);
  });
});
