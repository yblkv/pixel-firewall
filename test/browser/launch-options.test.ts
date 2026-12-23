import { type Browser, chromium } from 'playwright-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeBrowser, launchBrowser } from '../../src/browser/launch.js';

afterEach(() => {
  vi.restoreAllMocks();
});

// The message of the error that launchBrowser throws, or an empty text when it does not throw.
async function launchErrorMessage(): Promise<string> {
  return launchBrowser().then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
}

describe('launchBrowser', () => {
  // Playwright installs its own Ctrl+C handler by default. That handler closes the browser and ends the
  // program with code 130 before the report is printed. The program handles Ctrl+C itself, so the default
  // is switched off here.
  it('turns off the Playwright Ctrl+C handler for every launch attempt', async () => {
    const launchSpy = vi
      .spyOn(chromium, 'launch')
      .mockRejectedValue(new Error("Chromium distribution 'chrome' is not found"));

    await launchErrorMessage();

    expect(launchSpy.mock.calls.length).toBeGreaterThan(0);
    for (const [options] of launchSpy.mock.calls) {
      expect(options?.handleSIGINT).toBe(false);
    }
  });

  // No browser is installed: the message tells the user what to install.
  it('says that no browser was found, and how to install one', async () => {
    vi.spyOn(chromium, 'launch').mockRejectedValue(
      new Error("Chromium distribution 'chrome' is not found"),
    );

    expect(await launchErrorMessage()).toBe(
      'Could not find a browser. Install Google Chrome, or run "npx playwright-core install chromium".',
    );
  });

  // Chrome is installed, but it does not start. The advice to install a browser would be wrong here, so the
  // message names the installed browser and gives the first line of its own error.
  it('says that a browser is installed but did not start, with the first line of its error', async () => {
    vi.spyOn(chromium, 'launch').mockImplementation(async (options) => {
      if (options?.channel === 'chrome') {
        throw new Error('Target closed\nCall log:\n  browserType.launch: something else');
      }
      throw new Error("Chromium distribution 'msedge' is not found");
    });

    expect(await launchErrorMessage()).toBe(
      'A browser is installed but did not start: Target closed',
    );
  });

  // Chrome sometimes dies while it starts. The same channel is tried once more, with a new marker. The second
  // start is replaced by a stand-in browser: a real Chrome can die again under load, and this test checks the retry.
  it('tries an installed browser again, with a new marker, when it dies while it starts', async () => {
    const standInBrowser = {
      isConnected: () => true,
      close: async () => undefined,
    } as unknown as Browser;
    const launchSpy = vi
      .spyOn(chromium, 'launch')
      .mockRejectedValueOnce(new Error('Target page, context or browser has been closed'))
      .mockResolvedValueOnce(standInBrowser);

    const browser = await launchBrowser();
    expect(browser).toBe(standInBrowser);
    const [firstCall, secondCall] = launchSpy.mock.calls;
    expect(firstCall?.[0]?.channel).toBe('chrome');
    expect(secondCall?.[0]?.channel).toBe('chrome');
    expect(firstCall?.[0]?.args?.[0]).not.toBe(secondCall?.[0]?.args?.[0]);
    await closeBrowser(browser);
  });

  // The installed browser dies on both tries. The error still names the installed browser and its real cause.
  it('gives the same clear error when the installed browser dies on both tries', async () => {
    const launchSpy = vi
      .spyOn(chromium, 'launch')
      .mockRejectedValue(new Error('Target page, context or browser has been closed'));

    expect(await launchErrorMessage()).toBe(
      'A browser is installed but did not start: Target page, context or browser has been closed',
    );
    const chromeCalls = launchSpy.mock.calls.filter(([options]) => options?.channel === 'chrome');
    expect(chromeCalls.length).toBe(2);
  });
});
