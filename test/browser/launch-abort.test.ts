import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeBrowser, launchBrowser, runningBrowserProcessIds } from '../../src/browser/launch.js';
import { scanPage } from '../../src/scan/scan-page.js';
import { waitForNoBrowserProcess } from './wait-for-no-browser.js';

// These tests start real Chrome. Each one checks the processes of its own browsers, so no other test's browser
// is counted here: the processes that were running before the aborted start are the ones that must stay alive.

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-launch-abort-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

// The browser processes that are running now and were not running before. Chrome's processes that are being
// killed still show in ps for a moment, so the check waits a few seconds for them to go.
async function waitForNewProcessIds(before: readonly number[]): Promise<number[]> {
  const deadline = Date.now() + 3_000;
  let newIds = await newProcessIdsSince(before);
  while (newIds.length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    newIds = await newProcessIdsSince(before);
  }
  return newIds;
}

async function newProcessIdsSince(before: readonly number[]): Promise<number[]> {
  const current = await runningBrowserProcessIds();
  return current.filter((processId) => !before.includes(processId));
}

// Aborts the controller after the given time. The returned promise ends after the abort, so the test can wait
// for the launch to be stopped only once the reason of the abort exists.
function abortAfter(controller: AbortController, milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => {
      controller.abort();
      resolve();
    }, milliseconds);
  });
}

describe('launchBrowser stopped by its signal', () => {
  it('rejects with the signal reason when the signal is aborted right after the start', async () => {
    const controller = new AbortController();
    const starting = launchBrowser(controller.signal);
    controller.abort();

    await expect(starting).rejects.toBe(controller.signal.reason);
    expect(await waitForNoBrowserProcess()).toEqual([]);
  }, 60_000);

  it('rejects and leaves no browser process when the signal is aborted 50 ms after the start', async () => {
    const controller = new AbortController();
    const starting = launchBrowser(controller.signal);
    await abortAfter(controller, 50);

    await expect(starting).rejects.toBe(controller.signal.reason);
    expect(await waitForNoBrowserProcess()).toEqual([]);
  }, 60_000);

  // Two browsers of one program: the stopped start must kill only its own processes.
  it('leaves a neighbouring browser of the same program running', async () => {
    const neighbour = await launchBrowser();
    try {
      const neighbourProcessIds = await runningBrowserProcessIds();
      const controller = new AbortController();
      const starting = launchBrowser(controller.signal);
      await abortAfter(controller, 50);
      await expect(starting).rejects.toBe(controller.signal.reason);

      // Chrome's helper processes come and go on their own, so the neighbour is checked by asking it for its
      // version: that answer comes only from a live, responding browser.
      expect(neighbour.isConnected()).toBe(true);
      expect(await neighbour.version()).toMatch(/^\d+\.\d+/);
      expect(await waitForNewProcessIds(neighbourProcessIds)).toEqual([]);
    } finally {
      await closeBrowser(neighbour);
    }
    expect(await waitForNoBrowserProcess()).toEqual([]);
  }, 60_000);

  // The time limit of a check is the case that matters in practice: scanPage must end with no Chrome left.
  it('ends a check that runs out of time during the start, with no browser process left', async () => {
    const pagePath = join(workFolder, 'page.html');
    await writeFile(pagePath, '<p>A short page.</p>', 'utf-8');
    const processIdsBefore = await runningBrowserProcessIds();

    const result = await scanPage(pagePath, { timeoutMilliseconds: 50 });

    expect(result.isComplete).toBe(false);
    expect(result.incompleteReasons).toContain('time-limit');
    expect(await waitForNewProcessIds(processIdsBefore)).toEqual([]);
  }, 60_000);
});
