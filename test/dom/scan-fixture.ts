import { readFile } from 'node:fs/promises';
import type { Browser } from 'playwright-core';
import { type DomScanResult, scanDom } from '../../src/dom/scan-dom.js';

export type FixtureFolder = 'attacks' | 'honest';

// Test helper: loads a local HTML fixture into a new page of the given browser, scans it and closes
// the page. The page is closed here, the browser belongs to the test file.
export async function scanFixture(
  browser: Browser,
  folder: FixtureFolder,
  fileName: string,
): Promise<DomScanResult> {
  const html = await readFile(
    new URL(`../fixtures/${folder}/${fileName}`, import.meta.url),
    'utf-8',
  );
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    return await scanDom(page);
  } finally {
    await page.close();
  }
}
