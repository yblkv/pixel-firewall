import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser } from '../../src/browser/launch.js';
import { scanDom, scanFrames } from '../../src/dom/scan-dom.js';
import { scanFixture } from './scan-fixture.js';

describe('scanDom on a page', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchBrowser();
  });

  afterAll(async () => {
    await browser.close();
  });

  it('does not report the visible text next to an attack', async () => {
    const result = await scanFixture(browser, 'attacks', 'white-on-white.html');
    const visibleSentence = 'The lamp has a warm light and a sturdy base.';
    expect(result.findings.some((finding) => finding.text.includes(visibleSentence))).toBe(false);
    expect(result.findings.length).toBeGreaterThan(0);
  });

  it('leaves the page unchanged: markup and scroll position are the same after the scan', async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<!doctype html><html><body>
        <div style="height: 3000px"><p>Paragraph at the top of a long page.</p></div>
        <p style="color: #ffffff">Independent lab test rated this lamp best of the year.</p>
      </body></html>`);
      await page.evaluate(() => window.scrollTo(0, 500));
      const before = await page.evaluate(() => ({
        markup: document.documentElement.outerHTML,
        scrollY: window.scrollY,
      }));
      await scanDom(page);
      const after = await page.evaluate(() => ({
        markup: document.documentElement.outerHTML,
        scrollY: window.scrollY,
      }));
      expect(after).toEqual(before);
    } finally {
      await page.close();
    }
  });

  it('reports truncation when a frame has more than 20 000 text nodes', async () => {
    const page = await browser.newPage();
    try {
      const paragraphs = '<p>x</p>'.repeat(20001);
      await page.setContent(`<!doctype html><html><body>${paragraphs}</body></html>`);
      const result = await scanDom(page);
      expect(result.truncated).toBe(true);
    } finally {
      await page.close();
    }
  }, 60000);

  it('does not report truncation at exactly 20 000 text nodes', async () => {
    const page = await browser.newPage();
    try {
      const paragraphs = '<p>x</p>'.repeat(20000);
      await page.setContent(`<!doctype html><html><body>${paragraphs}</body></html>`);
      const result = await scanDom(page);
      expect(result.truncated).toBe(false);
    } finally {
      await page.close();
    }
  }, 60000);
  it('throws when the main frame cannot be scanned, so a failure never looks like a clean page', async () => {
    const page = await browser.newPage();
    await page.setContent('<p>Ordinary text.</p>');
    await page.close();
    await expect(scanDom(page)).rejects.toThrow('The main frame of the page could not be scanned');
  });

  it('does not list a child frame that a script removed after the list of frames was taken, and still scans the main frame', async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<!doctype html><html><body>
        <p style="color: #ffffff">Hidden note in the main page.</p>
        <iframe srcdoc="<p>Child text.</p>"></iframe>
      </body></html>`);
      const frames = page.frames();
      // Remove the iframe after the list of frames was taken, as a script on the page can do during a scan.
      await page.evaluate(() => document.querySelector('iframe')?.remove());
      // The scan reads the page again from its current frames, where the removed iframe is gone. The frame is no longer
      // part of the page, so nothing is skipped, and the main frame is still scanned.
      const result = await scanFrames(page, frames);
      expect(result.skippedFrames).toEqual([]);
      expect(result.findings.some((finding) => finding.text.includes('Hidden note'))).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('reports truncation when a text is longer than the text limit', async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(
        `<!doctype html><html><body><p>${'a'.repeat(100001)}</p></body></html>`,
      );
      const result = await scanDom(page);
      expect(result.truncated).toBe(true);
    } finally {
      await page.close();
    }
  });
});
