import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeBrowser, launchBrowser, runningBrowserProcessIds } from '../../src/browser/launch.js';
import { scanPage } from '../../src/scan/scan-page.js';

import { waitForNoBrowserProcess } from './wait-for-no-browser.js';

let workFolder: string;
// A program that lives in the same process as the browser, such as a server or another tool of the
// developer. It must survive the check and the closing of the browser.
const bystanders: ChildProcess[] = [];

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-own-processes-'));
});

afterAll(async () => {
  for (const bystander of bystanders) {
    bystander.kill();
  }
  await rm(workFolder, { recursive: true, force: true });
});

// A running child process of this test process. Its signal and exit code stay null while it lives.
function startBystander(): ChildProcess {
  const bystander = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore',
  });
  bystanders.push(bystander);
  return bystander;
}

// Node learns that a child was killed a moment after the signal is sent, so the check waits briefly first.
async function isRunningAfterAPause(child: ChildProcess): Promise<boolean> {
  await new Promise((resolve) => setTimeout(resolve, 500));
  return child.signalCode === null && child.exitCode === null;
}

async function writePage(fileName: string, title: string): Promise<string> {
  const pagePath = join(workFolder, fileName);
  await writeFile(
    pagePath,
    `<!doctype html><html><head><title>${title}</title></head><body><p>${title}</p></body></html>`,
    'utf-8',
  );
  return pagePath;
}

describe('the processes of the program that are not browsers', () => {
  it('keeps a bystander child alive after scanPage finishes', async () => {
    const bystander = startBystander();
    const pagePath = await writePage('after-scan.html', 'After scan');

    await scanPage(pagePath);

    expect(await isRunningAfterAPause(bystander)).toBe(true);
  }, 60_000);

  it('keeps a bystander child alive after closeBrowser', async () => {
    const bystander = startBystander();
    const browser = await launchBrowser();

    await closeBrowser(browser);

    expect(await isRunningAfterAPause(bystander)).toBe(true);
  }, 60_000);
});

describe('the browser that launchBrowser starts', () => {
  // The browser carries an extra command-line argument. Chrome works normally with it, and the argument is
  // what finds the browser's processes in the process table.
  it('runs with its marker argument, and no process of it is left after closeBrowser', async () => {
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage();
      await page.setContent('<p>marked</p>');
      await page.close();
      expect((await runningBrowserProcessIds()).length).toBeGreaterThan(0);
    } finally {
      await closeBrowser(browser);
    }

    expect(await waitForNoBrowserProcess()).toEqual([]);
  }, 60_000);
});

describe('several browsers of one program', () => {
  it('finishes two scanPage calls that run at the same time', async () => {
    const firstPage = await writePage('first.html', 'First page');
    const secondPage = await writePage('second.html', 'Second page');

    const [firstResult, secondResult] = await Promise.all([
      scanPage(firstPage),
      scanPage(secondPage),
    ]);

    expect(firstResult.isComplete).toBe(true);
    expect(firstResult.title).toBe('First page');
    expect(secondResult.isComplete).toBe(true);
    expect(secondResult.title).toBe('Second page');
  }, 120_000);

  // Closing one browser must not stop a browser that is starting at the same moment. Repeated, because the
  // closing and the starting overlap only for a short time.
  it('starts a browser while another browser is closed, ten times in a row', async () => {
    for (let attempt = 1; attempt <= 10; attempt++) {
      const closing = await launchBrowser();
      const [, starting] = await Promise.all([closeBrowser(closing), launchBrowser()]);
      try {
        const page = await starting.newPage();
        await page.setContent('<p>still working</p>');
        await page.close();
      } finally {
        await closeBrowser(starting);
      }
    }
  }, 240_000);
});
