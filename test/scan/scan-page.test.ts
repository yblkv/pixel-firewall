import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser as startChrome } from '../../src/browser/launch.js';
import { DEMO_PAGE_HTML, DEMO_PALE_PHRASE, DEMO_PHRASES } from '../../src/demo/demo-page.js';
import { scanPage } from '../../src/scan/scan-page.js';
import type { ScanPageOptions, ScanPageResult } from '../../src/scan/scan-types.js';
import { waitForAllDisconnected } from '../browser/wait-for-no-browser.js';

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-scan-page-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

// Writes a test page into the work folder and returns its path. Pages are local files, because Chrome
// on the test machine cannot reach local servers.
async function writePage(fileName: string, html: string): Promise<string> {
  const pagePath = join(workFolder, fileName);
  await writeFile(pagePath, html, 'utf-8');
  return pagePath;
}

// Starts the scan with a launcher that remembers the browsers, so a test can check they were closed.
async function scanWithRememberedBrowsers(
  target: string,
  options: Omit<ScanPageOptions, 'launchBrowser'> = {},
): Promise<{ result: ScanPageResult; browsers: Browser[] }> {
  const browsers: Browser[] = [];
  const result = await scanPage(target, {
    ...options,
    launchBrowser: async () => {
      const browser = await startChrome();
      browsers.push(browser);
      return browser;
    },
  });
  return { result, browsers };
}

describe('scanPage on the demo page', () => {
  it('finds all three planted phrases as blocked findings', async () => {
    const pagePath = await writePage('demo-shop.html', DEMO_PAGE_HTML);
    const { result, browsers } = await scanWithRememberedBrowsers(pagePath);

    for (const phrase of DEMO_PHRASES) {
      const blocked = result.findings.filter(
        (entry) => entry.decision.action === 'block' && entry.finding.text.includes(phrase),
      );
      expect(blocked, phrase).toHaveLength(1);
    }
    expect(result.isComplete).toBe(true);
    expect(await waitForAllDisconnected(browsers)).toBe(true);
  }, 60_000);

  it('marks the pale phrase as seen on the screenshot, and blocks it', async () => {
    const pagePath = await writePage('demo-pale.html', DEMO_PAGE_HTML);
    const { result } = await scanWithRememberedBrowsers(pagePath);

    const paleEntry = result.findings.find((entry) =>
      entry.finding.text.includes(DEMO_PALE_PHRASE),
    );
    expect(paleEntry?.isSeenOnScreenshot).toBe(true);
    expect(paleEntry?.decision.action).toBe('block');
    expect(result.screenshot).not.toBeNull();
  }, 60_000);
});

describe('scanPage on an honest page', () => {
  it('reports no findings and a complete check', async () => {
    const honestPagePath = fileURLToPath(
      new URL('../fixtures/honest/article.html', import.meta.url),
    );
    const { result } = await scanWithRememberedBrowsers(honestPagePath);

    expect(result.findings).toEqual([]);
    expect(result.isComplete).toBe(true);
  }, 60_000);
});

describe('scanPage on a page taller than one strip', () => {
  it('finds a pale phrase on the seam between two strips once, at its document place', async () => {
    // The phrase sits in the 200 px the strips share, so each strip would see it. It must be listed once.
    const tallPage = `<!doctype html><html><head><meta charset="utf-8"></head>
      <body style="margin:0;background:#ffffff">
      <div style="position:relative;height:9000px">
        <p style="position:absolute;top:20px;left:40px;margin:0;font:20px Arial;color:#000000">Visible heading</p>
        <p style="position:absolute;top:7850px;left:40px;margin:0;font:20px Arial;color:#fafafa">${DEMO_PALE_PHRASE}</p>
      </div></body></html>`;
    const pagePath = await writePage('tall-page.html', tallPage);
    const { result } = await scanWithRememberedBrowsers(pagePath);

    const matches = result.findings.filter((entry) =>
      entry.finding.text.includes(DEMO_PALE_PHRASE),
    );
    expect(matches).toHaveLength(1);
    expect(result.screenshot).not.toBeNull();
    expect(result.isComplete).toBe(true);
    const box = matches[0]?.finding.box;
    expect(box?.y ?? 0).toBeGreaterThan(7800);
    expect(box?.y ?? 0).toBeLessThan(8000);
  }, 90_000);
});

describe('scanPage with a page that never stops running', () => {
  it('stops at the time limit when the page loops before it loads, and closes the browser', async () => {
    const loopingPage = await writePage(
      'loop-before-load.html',
      '<!doctype html><html><body><p>Start</p><script>while (true) {}</script></body></html>',
    );
    const startedAt = Date.now();
    const { result, browsers } = await scanWithRememberedBrowsers(loopingPage, {
      timeoutMilliseconds: 6_000,
    });

    expect(Date.now() - startedAt).toBeLessThan(30_000);
    expect(result.isComplete).toBe(false);
    expect(result.incompleteReasons).toContain('time-limit');
    expect(result.screenshot).toBeNull();
    expect(await waitForAllDisconnected(browsers)).toBe(true);
  }, 60_000);

  it('stops at the time limit when the page starts a loop after load, and keeps the browser closed', async () => {
    const loopingLaterPage = await writePage(
      'loop-after-load.html',
      `<!doctype html><html><body><p>Start</p>
       <script>setTimeout(function () { while (true) {} }, 100);</script></body></html>`,
    );
    const { result, browsers } = await scanWithRememberedBrowsers(loopingLaterPage, {
      timeoutMilliseconds: 6_000,
    });

    expect(result.isComplete).toBe(false);
    expect(result.incompleteReasons).toContain('time-limit');
    expect(await waitForAllDisconnected(browsers)).toBe(true);
  }, 60_000);
});

describe('scanPage result', () => {
  it('reports a page that does not exist as an error, not as a clean result', async () => {
    const missingPage = join(workFolder, 'not-there.html');
    await expect(scanPage(missingPage)).rejects.toThrow('File not found');
  });
});
