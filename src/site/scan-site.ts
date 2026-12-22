import { SYSTEM_CLOCK } from './clock.js';
import { createCrawlFrontier } from './crawl-frontier.js';
import {
  DEFAULT_MAXIMUM_PAGES,
  DEFAULT_TIME_LIMIT_MILLISECONDS,
  MAXIMUM_CONSECUTIVE_FAILURES,
  PAUSE_BETWEEN_PAGES_MILLISECONDS,
} from './crawl-limits.js';
import { groupFindingsAcrossPages } from './group-findings.js';
import { createHttpLoader } from './http-loader.js';
import { createOpenPolicy, loadRobotsPolicy, type RobotsPolicy } from './robots.js';
import type {
  IncompleteReason,
  ResourceLoader,
  ScanSiteOptions,
  SiteScanResult,
} from './site-types.js';
import { checkLinkAddress, parseStartAddress, siteKeyOf } from './url-rules.js';
import {
  type CrawlRecords,
  type VisitContext,
  type VisitOutcome,
  visitPage,
} from './visit-page.js';

// The origin the result reports. A file: site has no origin of its own, so its scheme is reported.
function originOf(url: URL): string {
  return url.protocol === 'file:' ? 'file:' : url.origin;
}

// robots.txt is needed for every page but the start page. A file: start has no robots.txt.
async function loadRobotsForSite(
  options: ScanSiteOptions,
  siteUrl: URL,
  siteKey: string,
): Promise<RobotsPolicy> {
  if (options.ignoreRobots === true) {
    return createOpenPolicy('ignored');
  }
  if (siteUrl.protocol === 'file:') {
    return createOpenPolicy('not-applicable');
  }
  const loadResource: ResourceLoader =
    options.loadResource ??
    createHttpLoader({
      isAllowedAddress: (address) => siteKeyOf(new URL(address)) === siteKey,
    });
  return loadRobotsPolicy(siteUrl.origin, loadResource);
}

// The outcomes after which the crawl must stop at once.
function stopReasonOf(outcome: VisitOutcome): IncompleteReason | null {
  if (outcome.kind === 'rate-limited') {
    return 'rate-limited';
  }
  if (outcome.kind === 'interrupted') {
    return 'aborted';
  }
  return null;
}

// Checks a site breadth-first, starting from the given address. Every page is checked one at a time, with a
// pause between pages. Errors of one page do not stop the crawl; the result says what was not checked.
export async function scanSite(
  startUrl: string,
  options: ScanSiteOptions,
): Promise<SiteScanResult> {
  const startAddress = parseStartAddress(startUrl);
  const clock = options.clock ?? SYSTEM_CLOCK;
  const signal = options.signal ?? new AbortController().signal;
  const startedAt = clock.now();
  const maximumPages = options.maximumPages ?? DEFAULT_MAXIMUM_PAGES;
  const timeLimitMilliseconds = options.timeLimitMilliseconds ?? DEFAULT_TIME_LIMIT_MILLISECONDS;
  const records: CrawlRecords = { pages: [], skipped: [] };
  const warnings: string[] = [];
  const context: VisitContext = {
    scanOne: options.scanOne,
    signal,
    records,
    onPage: options.onPage,
  };

  // The start page is always checked, even when robots.txt forbids the rest. Its final address
  // (after redirects) defines the site, so the crawl stays on the site the user started from.
  options.onProgress?.({ checkedCount: 0, queuedCount: 0, currentUrl: startAddress.href });
  const startVisit = await visitPage(startAddress.href, 0, null, () => true, context);
  const startFinalUrl =
    startVisit.kind === 'checked' || startVisit.kind === 'rate-limited'
      ? startVisit.finalUrl
      : null;
  const siteUrl = startFinalUrl ?? startAddress;
  const siteKey = siteKeyOf(siteUrl);

  let stopReason: IncompleteReason | null = stopReasonOf(startVisit);
  let consecutiveFailures = startVisit.kind === 'failed' ? 1 : 0;
  let requestedCount = 1;

  // No robots.txt download after a stop: the crawl will not open any other page.
  const robotsPolicy =
    stopReason === null
      ? await loadRobotsForSite(options, siteUrl, siteKey)
      : createOpenPolicy('not-loaded');
  if (robotsPolicy.warning !== null) {
    warnings.push(robotsPolicy.warning);
  }

  const frontier = createCrawlFrontier({
    siteKey,
    isAllowedByRobots: (url) => robotsPolicy.isAllowed(url),
    skippedAddresses: records.skipped,
  });
  if (startFinalUrl !== null) {
    frontier.claimFinalPage(startFinalUrl);
  }

  function offerLinks(links: readonly string[], pageUrl: URL, depth: number): void {
    for (const href of links) {
      frontier.offer(checkLinkAddress(href, pageUrl.href), depth);
    }
  }
  if (startVisit.kind === 'checked') {
    offerLinks(startVisit.links, startVisit.finalUrl, 1);
  }

  // The pause is at least the crawl-delay of robots.txt, and never more than the global limit of 10 s.
  const pauseMilliseconds = Math.max(
    PAUSE_BETWEEN_PAGES_MILLISECONDS,
    robotsPolicy.crawlDelayMilliseconds,
  );

  while (stopReason === null && frontier.queuedCount > 0) {
    await clock.sleep(pauseMilliseconds, signal);
    if (signal.aborted) {
      stopReason = 'aborted';
      break;
    }
    if (clock.now() - startedAt >= timeLimitMilliseconds) {
      stopReason = 'time-limit';
      break;
    }
    if (requestedCount >= maximumPages) {
      stopReason = 'max-pages';
      break;
    }
    if (consecutiveFailures >= MAXIMUM_CONSECUTIVE_FAILURES) {
      // Five failures in a row usually mean the site blocks us. Going on would only add noise.
      stopReason = 'too-many-failures';
      break;
    }
    const nextPage = frontier.next();
    if (nextPage === undefined) {
      break;
    }
    options.onProgress?.({
      checkedCount: requestedCount,
      queuedCount: frontier.queuedCount,
      currentUrl: nextPage.url.href,
    });
    requestedCount++;
    const outcome = await visitPage(
      nextPage.url.href,
      nextPage.depth,
      siteKey,
      (url) => frontier.claimFinalPage(url),
      context,
    );
    stopReason = stopReasonOf(outcome);
    consecutiveFailures = outcome.kind === 'failed' ? consecutiveFailures + 1 : 0;
    if (outcome.kind === 'checked') {
      offerLinks(outcome.links, outcome.finalUrl, nextPage.depth + 1);
    }
  }

  const uncheckedKnownCount = frontier.queuedCount;
  const scannedCount = records.pages.filter((page) => page.status === 'scanned').length;
  const incompleteCount = records.pages.filter((page) => page.status === 'incomplete').length;
  const failedCount = records.pages.filter((page) => page.status === 'failed').length;

  // The reasons are collected, not only the first one: a crawl can be cut short and still have failed pages.
  const incompleteReasons: IncompleteReason[] = [];
  if (stopReason !== null) {
    incompleteReasons.push(stopReason);
  }
  if (failedCount > 0) {
    incompleteReasons.push('failed-pages');
  }
  if (incompleteCount > 0) {
    incompleteReasons.push('incomplete-pages');
  }
  if (records.skipped.some((skippedAddress) => skippedAddress.reason === 'robots')) {
    incompleteReasons.push('blocked-by-robots');
  }
  if (records.skipped.some((skippedAddress) => skippedAddress.reason === 'limit')) {
    incompleteReasons.push('limit-reached');
  }

  return {
    startUrl,
    siteOrigin: originOf(siteUrl),
    pages: records.pages,
    skipped: records.skipped,
    groups: groupFindingsAcrossPages(records.pages),
    counts: {
      scanned: scannedCount,
      incomplete: incompleteCount,
      failed: failedCount,
      skipped: records.skipped.length,
      uncheckedKnown: uncheckedKnownCount,
    },
    robotsStatus: robotsPolicy.status,
    warnings,
    isComplete: incompleteReasons.length === 0,
    incompleteReasons,
    elapsedMilliseconds: clock.now() - startedAt,
  };
}
