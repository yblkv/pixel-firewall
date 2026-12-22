import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanPage } from '../../src/scan/scan-page.js';
import { waitForNoBrowserProcess } from '../browser/wait-for-no-browser.js';

// The time limit of the test. A check that hangs must end close to it, and the browser must be gone.
const TIME_LIMIT_MILLISECONDS = 4_000;
// Closing the browser is bounded, so the whole check ends within a few seconds after the limit.
const ALLOWED_OVERRUN_MILLISECONDS = 6_000;

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-endless-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

// Runs the check on an endless page and checks the three promises: it ends at the limit, it reports the
// check as not finished, and no browser process is left behind.
async function expectEndlessPageToStop(pagePath: string): Promise<void> {
  const startedAt = Date.now();
  const result = await scanPage(pagePath, { timeoutMilliseconds: TIME_LIMIT_MILLISECONDS });
  const elapsedMilliseconds = Date.now() - startedAt;

  expect(result.isComplete).toBe(false);
  expect(result.incompleteReasons).toContain('time-limit');
  expect(elapsedMilliseconds).toBeLessThan(TIME_LIMIT_MILLISECONDS + ALLOWED_OVERRUN_MILLISECONDS);
  expect(await waitForNoBrowserProcess()).toEqual([]);
}

describe('endless pages', () => {
  it('stops a page whose script never ends while it loads', async () => {
    const pagePath = join(workFolder, 'endless-while-loading.html');
    await writeFile(
      pagePath,
      '<!doctype html><title>Loop</title><script>while (true) {}</script>',
      'utf-8',
    );
    await expectEndlessPageToStop(pagePath);
  }, 60_000);

  it('stops a page whose script never ends after it loaded', async () => {
    const pagePath = join(workFolder, 'endless-after-load.html');
    await writeFile(
      pagePath,
      '<!doctype html><title>Loop</title><script>window.addEventListener("load", () => { while (true) {} });</script>',
      'utf-8',
    );
    await expectEndlessPageToStop(pagePath);
  }, 60_000);
});
