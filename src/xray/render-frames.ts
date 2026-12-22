import type { BrowserContext, Page } from 'playwright-core';
import { closeBrowser, launchBrowser } from '../browser/launch.js';
import type { XrayPlan } from './plan.js';
import { xraySchedule } from './schedule.js';
import {
  BEAM_LEAD_PIXELS,
  FLASH_DISTANCE_PIXELS,
  renderXrayStage,
  showXrayProgress,
  XRAY_SHELL_HTML,
} from './stage-page.js';
import type { XrayFrame } from './types.js';

// Opens the X-ray page in the given context and draws the stage with the plan. The context must be
// offline: the page text is hostile, so nothing may load from the network. Every request that still
// goes out is aborted as a second guard.
export async function prepareXrayPage(context: BrowserContext, plan: XrayPlan): Promise<Page> {
  await context.route('**/*', (route) => route.abort());
  const page = await context.newPage();
  await page.setContent(XRAY_SHELL_HTML);
  await page.evaluate(renderXrayStage, plan);
  return page;
}

// Draws every frame of the animation. Each frame is a screenshot of the same stage, so the frames
// are the same size and the same frame always looks the same.
export async function renderXrayFrames(plan: XrayPlan): Promise<XrayFrame[]> {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({
      viewport: { width: plan.layout.width, height: plan.layout.height },
      deviceScaleFactor: 1,
      offline: true,
      acceptDownloads: false,
      serviceWorkers: 'block',
    });
    const page = await prepareXrayPage(context, plan);

    const frames: XrayFrame[] = [];
    for (const step of xraySchedule()) {
      await page.evaluate(showXrayProgress, {
        progress: step.progress,
        beamLeadPixels: BEAM_LEAD_PIXELS,
        flashDistancePixels: FLASH_DISTANCE_PIXELS,
      });
      frames.push({
        png: await page.screenshot({ type: 'png' }),
        delayMilliseconds: step.delayMilliseconds,
      });
    }
    return frames;
  } finally {
    // Closing the browser also closes its contexts. The browser is closed even when a frame failed.
    await closeBrowser(browser);
  }
}
