import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser } from '../../src/browser/launch.js';
import { scanPage } from '../../src/scan/scan-page.js';

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-status-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

// This machine's Chrome cannot reach the network from the tests, so the answer is faked: every request of
// the check's browser context is answered with the given status by a route. The route runs before any
// network access, so the check sees a normal HTTP answer with that status.
async function browserAnswering(status: number): Promise<Browser> {
  const browser = await launchBrowser();
  const createContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await createContext(options);
    await context.route('**/*', (route) =>
      route.fulfill({
        status,
        contentType: 'text/html',
        body: '<!doctype html><html><body><p>Answer</p></body></html>',
      }),
    );
    return context;
  };
  return browser;
}

describe('scanPage httpStatus', () => {
  for (const status of [200, 404, 429]) {
    it(`gives the numeric status ${status} of the main document`, async () => {
      const result = await scanPage('https://example.test/page', {
        launchBrowser: () => browserAnswering(status),
      });
      expect(result.httpStatus).toBe(status);
    }, 60_000);
  }

  it('has no status for a local file', async () => {
    const pagePath = join(workFolder, 'local.html');
    await writeFile(pagePath, '<!doctype html><html><body><p>Local</p></body></html>', 'utf-8');
    const result = await scanPage(pagePath);
    expect(result.httpStatus).toBeUndefined();
  }, 60_000);
});
