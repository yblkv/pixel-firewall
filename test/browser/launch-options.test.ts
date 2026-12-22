import { chromium } from 'playwright-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { launchBrowser } from '../../src/browser/launch.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('launchBrowser', () => {
  // Playwright installs its own Ctrl+C handler by default. That handler closes the browser and ends the
  // program with code 130 before the report is printed. The program handles Ctrl+C itself, so the default
  // is switched off here.
  it('turns off the Playwright Ctrl+C handler for every launch attempt', async () => {
    const launchSpy = vi
      .spyOn(chromium, 'launch')
      .mockRejectedValue(new Error('no browser in this test'));

    await expect(launchBrowser()).rejects.toThrow('Could not start a browser');

    expect(launchSpy.mock.calls.length).toBeGreaterThan(0);
    for (const [options] of launchSpy.mock.calls) {
      expect(options?.handleSIGINT).toBe(false);
    }
  });
});
