import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { launchBrowser } from '../../src/browser/launch.js';
import { DEMO_PAGE_HTML } from '../../src/demo/demo-page.js';
import { createOcrEngine } from '../../src/pixels/ocr-engine.js';
import { scanPage } from '../../src/scan/scan-page.js';

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-reuse-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

describe('scanPage with a browser and an OCR engine from the caller', () => {
  it('uses the caller browser, closes its own context, and leaves the browser open', async () => {
    const pagePath = join(workFolder, 'demo-shop.html');
    await writeFile(pagePath, DEMO_PAGE_HTML, 'utf-8');
    const browser: Browser = await launchBrowser();
    try {
      const result = await scanPage(pagePath, { browser });

      expect(result.findings.some((entry) => entry.decision.action === 'block')).toBe(true);
      expect(browser.isConnected()).toBe(true);
      expect(browser.contexts()).toHaveLength(0);
      // The same browser can check the next page: the caller decides when it closes.
      const secondResult = await scanPage(pagePath, { browser });
      expect(secondResult.isComplete).toBe(true);
    } finally {
      await browser.close();
    }
  }, 120_000);

  // The renderer of a page that never stops cannot answer, so its context may stay open until the browser
  // closes. The check does not wait for it beyond a short bound, so the check ends on time. The caller's
  // browser must still work afterwards.
  it('keeps the caller browser usable after a page that never stops running, and ends the check on time', async () => {
    const loopingPath = join(workFolder, 'loop.html');
    await writeFile(
      loopingPath,
      '<!doctype html><html><body><script>while (true) {}</script></body></html>',
      'utf-8',
    );
    const browser = await launchBrowser();
    try {
      const result = await scanPage(loopingPath, { browser, timeoutMilliseconds: 6_000 });

      expect(result.isComplete).toBe(false);
      expect(result.incompleteReasons).toContain('time-limit');
      expect(browser.isConnected()).toBe(true);
    } finally {
      await browser.close();
    }
  }, 60_000);

  it('does not close an OCR engine that the caller gave', async () => {
    const pagePath = join(workFolder, 'demo-engine.html');
    await writeFile(pagePath, DEMO_PAGE_HTML, 'utf-8');
    const engine = createOcrEngine();
    const closeSpy = vi.spyOn(engine, 'close');
    try {
      const result = await scanPage(pagePath, { ocrEngine: engine });

      expect(result.isComplete).toBe(true);
      expect(closeSpy).not.toHaveBeenCalled();
    } finally {
      await engine.close();
    }
  }, 120_000);
});
