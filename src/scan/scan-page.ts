import type { Browser, BrowserContext, Page } from 'playwright-core';
import { errors } from 'playwright-core';
import { closeBrowser, launchBrowser } from '../browser/launch.js';
import { CLEANUP_MILLISECONDS, settleWithin } from '../browser/settle-within.js';
import type { Box } from '../core/finding.js';
import { decide, type PolicyMode } from '../core/policy.js';
import type { SkippedFrame } from '../dom/scan-dom.js';
import { scanDom } from '../dom/scan-dom.js';
import type { OcrEngine } from '../pixels/ocr-engine.js';
import { scanScreenshot } from '../pixels/scan.js';
import type { ReviewedFinding } from '../pixels/types.js';
import { DEFAULT_SCREENSHOT_MODE } from '../pixels/types.js';
import {
  DEFAULT_SCAN_TIMEOUT_MILLISECONDS,
  LOAD_TIMEOUT_MILLISECONDS,
  RENDER_PAUSE_MILLISECONDS,
  VIEWPORT_HEIGHT,
  VIEWPORT_WIDTH,
} from './constants.js';
import { captureFullPage } from './full-page.js';
import { mergeChannels } from './merge-channels.js';
import { type PageWatch, watchPageNavigation } from './page-watch.js';
import { readLinks } from './read-links.js';
import type { IncompleteReason, ScanPageOptions, ScanPageResult } from './scan-types.js';
import { scrollThroughPage } from './scroll-page.js';
import { resolveScanTarget } from './target.js';
import { mergeTextureAreas } from './texture-areas.js';
import { TimeLimit, TimeLimitReachedError } from './time-limit.js';
import { verifyBlockedDomFindings } from './verify-dom-findings.js';
import { verifyBlockedPixelFindings } from './verify-pixel-findings.js';
import { waitMilliseconds } from './wait.js';

// Everything the check has learned so far. When the time limit ends the check, the result is built
// from this state, so the findings already found are kept and the check is marked incomplete.
interface ScanState {
  finalUrl: string;
  title: string;
  domFindings: ReviewedFinding[];
  pixelFindings: ReviewedFinding[];
  screenshot: Buffer | null;
  skippedFrames: SkippedFrame[];
  textureAreas: Box[];
  links: string[];
  // The status of the main document; null when the server gave no answer or the address is a local file.
  httpStatus: number | null;
  warnings: string[];
  incompleteReasons: IncompleteReason[];
}

// The settings of one check. They do not change while the check runs.
interface CheckSettings {
  readonly address: string;
  readonly mode: PolicyMode;
  readonly ocrEngine: OcrEngine | undefined;
  readonly limit: TimeLimit;
  readonly state: ScanState;
}

function markIncomplete(state: ScanState, reason: IncompleteReason): void {
  if (!state.incompleteReasons.includes(reason)) {
    state.incompleteReasons.push(reason);
  }
}

// Opens the address and waits for the load event. A load that does not finish in time is not an error
// when the document exists: the part that loaded is checked and the reader is warned.
async function openPage(
  page: Page,
  address: string,
  limit: TimeLimit,
  state: ScanState,
): Promise<void> {
  const loadTimeout = Math.max(
    1,
    Math.min(LOAD_TIMEOUT_MILLISECONDS, limit.remainingMilliseconds()),
  );
  try {
    const response = await limit.race(
      page.goto(address, { waitUntil: 'load', timeout: loadTimeout }),
    );
    // A local file has no HTTP status, so none is reported for it.
    if (response !== null && !address.startsWith('file:')) {
      state.httpStatus = response.status();
    }
    if (response !== null && response.status() >= 400) {
      state.warnings.push(
        `The server answered with HTTP status ${response.status()}. The check looked at that answer.`,
      );
    }
  } catch (error) {
    if (error instanceof TimeLimitReachedError || !(error instanceof errors.TimeoutError)) {
      throw error;
    }
    // Before the first byte of the document the page still has its empty address, so there is
    // nothing to check.
    if (page.url() === 'about:blank') {
      throw new Error(`The page did not start loading: ${address}`, { cause: error });
    }
    state.warnings.push(
      'The page did not finish loading in time. The part that loaded was checked.',
    );
  }
}

// The DOM channel. A failure of the main frame is thrown by scanDom and is an error, not a result.
// Blocked texts that are visible when the page is scrolled to them are animations, not hidden texts;
// they are removed after the scroll check.
async function readDomFindings(
  context: BrowserContext,
  page: Page,
  settings: CheckSettings,
): Promise<void> {
  const { mode, limit, state } = settings;
  const domResult = await limit.race(scanDom(page));
  const decidedFindings = domResult.findings.map((finding) => ({
    finding,
    decision: decide(finding, mode),
  }));
  state.domFindings = decidedFindings;
  state.skippedFrames = [...domResult.skippedFrames];
  if (domResult.truncated) {
    markIncomplete(state, 'truncated');
  }
  if (domResult.skippedFrames.length > 0) {
    markIncomplete(state, 'skipped-frames');
  }
  if (domResult.movingTextCount > 0) {
    // Not a verdict on the page: these texts changed while they were read, and no command among them was found.
    state.warnings.push(
      `${domResult.movingTextCount} moving text(s) could not be checked against the picture.`,
    );
  }

  const verification = await verifyBlockedDomFindings(context, page, decidedFindings, limit);
  state.domFindings = [...verification.findings];
  if (verification.unverifiedCount > 0) {
    state.warnings.push(
      `${verification.unverifiedCount} hidden text(s) stayed blocked: the check had no time or scroll stops left to see whether they only show on scroll.`,
    );
  }
}

// The pixel channel: the full-page screenshot, then the same check that the clean command uses.
async function readPixelFindings(
  context: BrowserContext,
  page: Page,
  settings: CheckSettings,
): Promise<void> {
  const { mode, limit, state, ocrEngine } = settings;
  const capture = await limit.race(captureFullPage(context, page, limit));
  state.screenshot = capture.png;
  if (capture.isHeightLimited) {
    markIncomplete(state, 'height-limit');
  }
  if (capture.isWiderThanViewport) {
    state.warnings.push(
      `The page is wider than ${VIEWPORT_WIDTH} px. The screenshot check did not read the part to the right.`,
    );
  }

  // OCR gets what is left of the time limit, so it cannot run past it. A ready engine is passed on only
  // when the caller gave one, because the option type does not accept "undefined" for it.
  const pixelScan = await limit.race(
    scanScreenshot(capture.png, {
      mode,
      ocrTimeoutMilliseconds: Math.max(1, limit.remainingMilliseconds()),
      ...(ocrEngine === undefined ? {} : { ocrEngine }),
    }),
  );
  // The blocks of the pixel check are looked at again after the page animations finished, because the
  // picture can catch a fade-in halfway. The verification also updates the screenshot it leaves behind.
  const verification = await limit.race(
    verifyBlockedPixelFindings(context, page, capture, pixelScan.findings, {
      mode,
      ocrEngine,
      limit,
    }),
  );
  state.pixelFindings = [...verification.findings];
  state.screenshot = verification.screenshot;
  // The pixel check reads the one stitched picture, so these areas are already in document coordinates.
  state.textureAreas = [...pixelScan.textureAreas];
  if (!pixelScan.isComplete) {
    markIncomplete(state, 'ocr-not-finished');
  }
}

// Closes the browser context of the check. A page that never stops running can keep the close waiting,
// so the wait is bounded: the browser is closed right after this anyway.
async function closeContextQuickly(context: BrowserContext): Promise<void> {
  await settleWithin(context.close(), CLEANUP_MILLISECONDS);
}

// Marks the check incomplete when the page became another document. The check is then not clean, even if
// everything read before the change was clean. Changes of the #fragment or history.pushState do not count.
function markPageChangeIfAny(watch: PageWatch, state: ScanState): boolean {
  if (!watch.hasChanged()) {
    return false;
  }
  markIncomplete(state, 'page-changed');
  return true;
}

// Checks one opened page. The context of the check is always closed, also when the check failed.
async function checkPage(browser: Browser, settings: CheckSettings): Promise<void> {
  const { address, limit, state } = settings;
  const contextCreation = browser.newContext({
    viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
    deviceScaleFactor: 1,
    acceptDownloads: false,
  });
  let context: BrowserContext;
  try {
    context = await limit.race(contextCreation);
  } catch (error) {
    // The context may still be created after the time limit. It is closed as soon as it is ready.
    contextCreation.then(closeContextQuickly).catch(() => undefined);
    throw error;
  }
  let page: Page | null = null;
  let watch: PageWatch | null = null;
  try {
    page = await limit.race(context.newPage());
    watch = await limit.race(watchPageNavigation(context, page));
    await openPage(page, address, limit, state);
    watch.startWatching();
    await limit.race(waitMilliseconds(RENDER_PAUSE_MILLISECONDS));
    await scrollThroughPage(context, page, limit);
    state.links = await limit.race(readLinks(context, page));
    // The page may have moved on during the scroll. Then nothing is read from the new document, and the
    // result says so.
    if (!markPageChangeIfAny(watch, state)) {
      await readDomFindings(context, page, settings);
      state.title = await limit.race(page.title());
      await readPixelFindings(context, page, settings);
      markPageChangeIfAny(watch, state);
    }
  } catch (error) {
    // A page that moves on can break the reading of the old document. That is a changed page, not an error.
    if (watch === null || error instanceof TimeLimitReachedError || !watch.hasChanged()) {
      throw error;
    }
    markIncomplete(state, 'page-changed');
  } finally {
    await watch?.stop();
    // The last address of the page, after all redirects and the changes made by the page itself.
    if (page !== null) {
      state.finalUrl = page.url();
    }
    await closeContextQuickly(context);
  }
}

// Uses the browser of the caller as it is, or starts one. A browser that was started here is always
// closed, also when the check failed. The caller's browser is never closed here.
async function checkWithBrowser(
  settings: CheckSettings,
  callerBrowser: Browser | undefined,
  launch: (signal: AbortSignal) => Promise<Browser>,
): Promise<void> {
  // The check is raced against the time limit as a whole. Some calls inside it do not take the limit, and a
  // page that hangs its own browser would keep them waiting forever.
  if (callerBrowser !== undefined) {
    await settings.limit.race(checkPage(callerBrowser, settings));
    return;
  }
  const launchController = new AbortController();
  const launching = launch(launchController.signal);
  let browser: Browser;
  try {
    browser = await settings.limit.race(launching);
  } catch (error) {
    // The time limit came during the start. The start is stopped and its processes are killed before this
    // returns, so no Chrome of this check is left running after the check has ended. The wait is short:
    // launch stops itself, and a start that ignores the signal is not waited for longer than the cleanup limit.
    launchController.abort();
    await settleWithin(
      launching.then((lateBrowser) => closeBrowser(lateBrowser)),
      CLEANUP_MILLISECONDS,
    );
    throw error;
  }
  try {
    await settings.limit.race(checkPage(browser, settings));
  } finally {
    // Closed even when the check was cut off: an abandoned check is ended by the closing of its browser.
    await closeBrowser(browser);
  }
}

function buildResult(state: ScanState): ScanPageResult {
  return {
    finalUrl: state.finalUrl,
    title: state.title,
    findings: mergeChannels(state.domFindings, state.pixelFindings),
    isComplete: state.incompleteReasons.length === 0,
    incompleteReasons: [...state.incompleteReasons],
    warnings: [...state.warnings],
    skippedFrames: state.skippedFrames,
    textureAreas: mergeTextureAreas(state.textureAreas),
    links: [...state.links],
    // The key is left out, not set to undefined, because the result type does not allow undefined here.
    ...(state.httpStatus === null ? {} : { httpStatus: state.httpStatus }),
    screenshot: state.screenshot,
  };
}

// Checks one page: a web address or a local .html file. Nothing on the page is changed, and nothing is
// downloaded. The result is complete only when every part of the check finished.
export async function scanPage(
  target: string,
  options: ScanPageOptions = {},
): Promise<ScanPageResult> {
  const address = await resolveScanTarget(target);
  const limit = new TimeLimit(options.timeoutMilliseconds ?? DEFAULT_SCAN_TIMEOUT_MILLISECONDS);
  const state: ScanState = {
    finalUrl: address,
    title: '',
    domFindings: [],
    pixelFindings: [],
    screenshot: null,
    skippedFrames: [],
    textureAreas: [],
    links: [],
    httpStatus: null,
    warnings: [],
    incompleteReasons: [],
  };
  const settings: CheckSettings = {
    address,
    mode: options.mode ?? DEFAULT_SCREENSHOT_MODE,
    ocrEngine: options.ocrEngine,
    limit,
    state,
  };
  try {
    await checkWithBrowser(settings, options.browser, options.launchBrowser ?? launchBrowser);
  } catch (error) {
    if (!(error instanceof TimeLimitReachedError)) {
      throw error;
    }
    markIncomplete(state, 'time-limit');
  } finally {
    limit.stop();
  }
  return buildResult(state);
}
