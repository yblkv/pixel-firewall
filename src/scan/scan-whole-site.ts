import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright-core';
import { closeBrowser, launchBrowser } from '../browser/launch.js';
import type { PolicyMode } from '../core/policy.js';
import type { OcrEngine } from '../pixels/ocr-engine.js';
import { createOcrEngine } from '../pixels/ocr-engine.js';
import { scanSite } from '../site/scan-site.js';
import type { ScanSiteOptions, SiteScanResult } from '../site/site-types.js';
import { scanPage } from './scan-page.js';

// The crawl options without scanOne, because this wrapper checks each page itself. A browser and an OCR
// engine passed in are used and not closed; otherwise the crawl starts its own and closes them at the end.
export type WholeSiteScanOptions = Omit<ScanSiteOptions, 'scanOne'> & {
  readonly mode?: PolicyMode;
  // The limit of one page check, see ScanPageOptions.timeoutMilliseconds.
  readonly pageTimeoutMilliseconds?: number;
  readonly browser?: Browser;
  readonly ocrEngine?: OcrEngine;
};

// Crawls a whole site and checks every page, sharing one browser and one OCR engine for all of them.
// Starting the browser is part of the check, so the browser is closed even when the crawl fails.
export async function scanWholeSite(
  startUrl: string,
  options: WholeSiteScanOptions,
): Promise<SiteScanResult> {
  const {
    mode,
    pageTimeoutMilliseconds,
    browser: providedBrowser,
    ocrEngine: providedOcrEngine,
    ...siteOptions
  } = options;
  const ocrEngine = providedOcrEngine ?? createOcrEngine();
  const browser = providedBrowser ?? (await launchBrowser());
  try {
    return await scanSite(startUrl, {
      ...siteOptions,
      // A local site has file: addresses on its pages. scanPage takes a path for those, not a file: address.
      scanOne: (url) =>
        scanPage(url.startsWith('file:') ? fileURLToPath(url) : url, {
          ...(mode === undefined ? {} : { mode }),
          ...(pageTimeoutMilliseconds === undefined
            ? {}
            : { timeoutMilliseconds: pageTimeoutMilliseconds }),
          browser,
          ocrEngine,
        }),
    });
  } finally {
    if (providedOcrEngine === undefined) {
      await ocrEngine.close();
    }
    if (providedBrowser === undefined) {
      await closeBrowser(browser);
    }
  }
}
