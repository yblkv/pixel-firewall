import { attemptPage } from './page-attempt.js';
import type {
  SitePageEvent,
  SitePageRecord,
  SiteScanPageResult,
  SkippedAddress,
} from './site-types.js';
import { shortenAddress, siteKeyOf } from './url-rules.js';

// Everything the crawl writes down while it checks pages.
export interface CrawlRecords {
  readonly pages: SitePageRecord[];
  readonly skipped: SkippedAddress[];
}

export interface VisitContext {
  readonly scanOne: (url: string, signal: AbortSignal) => Promise<SiteScanPageResult>;
  readonly signal: AbortSignal;
  readonly records: CrawlRecords;
  readonly onPage: ((event: SitePageEvent) => void) | undefined;
}

// What the crawl needs to know after one page: its links and its final address, or why it stopped.
export type VisitOutcome =
  | { readonly kind: 'checked'; readonly finalUrl: URL; readonly links: readonly string[] }
  | { readonly kind: 'failed' }
  | { readonly kind: 'rate-limited'; readonly finalUrl: URL | null }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'interrupted' };

// The site asked us to slow down or is down: the crawl must not keep pushing.
const STOP_HTTP_STATUSES = new Set([429, 503]);

function recordPage(context: VisitContext, page: SitePageRecord, screenshot: Buffer | null): void {
  context.records.pages.push(page);
  context.onPage?.({ page, screenshot });
}

function recordFailedPage(
  context: VisitContext,
  address: string,
  depth: number,
  reason: string,
): void {
  recordPage(
    context,
    {
      url: address,
      finalUrl: address,
      depth,
      title: '',
      status: 'failed',
      reason,
      findings: [],
      textureAreas: [],
      warnings: [],
    },
    null,
  );
}

function recordSkipped(
  context: VisitContext,
  address: string,
  reason: SkippedAddress['reason'],
  detail: string,
): void {
  context.records.skipped.push({ url: shortenAddress(address), reason, detail });
}

// Checks one page and writes it down. The page is attributed to its final address, so a redirect to
// another site or to a page that was checked already is not counted again.
//   expectedSiteKey: the site the crawl stays on; null for the start page, which defines the site.
//   claimFinalPage: true the first time a final address is seen.
export async function visitPage(
  address: string,
  depth: number,
  expectedSiteKey: string | null,
  claimFinalPage: (finalUrl: URL) => boolean,
  context: VisitContext,
): Promise<VisitOutcome> {
  const attempt = await attemptPage(address, context.scanOne, context.signal);
  if (attempt.kind === 'interrupted') {
    recordSkipped(context, address, 'interrupted', 'the crawl was stopped before this page ended');
    return { kind: 'interrupted' };
  }
  if (attempt.kind === 'failed') {
    recordFailedPage(context, address, depth, attempt.reason);
    return { kind: 'failed' };
  }

  const result = attempt.result;
  let finalUrl: URL;
  try {
    finalUrl = new URL(result.finalUrl);
  } catch {
    recordFailedPage(context, address, depth, 'the page ended on an address that is not valid');
    return { kind: 'failed' };
  }
  if (expectedSiteKey !== null && siteKeyOf(finalUrl) !== expectedSiteKey) {
    // The page's findings belong to another site, so they are dropped, not attributed to this one.
    recordSkipped(
      context,
      address,
      'other-site',
      `redirected to another site: ${finalUrl.hostname}`,
    );
    return { kind: 'skipped' };
  }
  if (!claimFinalPage(finalUrl)) {
    recordSkipped(context, address, 'duplicate', 'the same page was checked already');
    return { kind: 'skipped' };
  }
  if (result.httpStatus !== undefined && STOP_HTTP_STATUSES.has(result.httpStatus)) {
    recordFailedPage(
      context,
      address,
      depth,
      `HTTP ${result.httpStatus}: the site asked to slow down or is unavailable, so the crawl stops`,
    );
    return { kind: 'rate-limited', finalUrl };
  }

  let status: SitePageRecord['status'] = 'scanned';
  let reason: string | null = null;
  if (result.httpStatus !== undefined && result.httpStatus >= 400) {
    // An error page is checked, but it is not the page the reader meant, so the result is not complete.
    status = 'incomplete';
    reason = `HTTP ${result.httpStatus}`;
  } else if (!result.isComplete) {
    status = 'incomplete';
    reason = result.incompleteReasons.join(', ') || 'the check did not finish';
  }
  const page: SitePageRecord = {
    url: address,
    finalUrl: finalUrl.href,
    depth,
    title: result.title,
    status,
    reason,
    findings: result.findings,
    textureAreas: result.textureAreas,
    warnings: result.warnings,
  };
  // The screenshot goes to onPage only. It is not kept, so a big site does not fill the memory.
  recordPage(context, page, result.screenshot);
  return { kind: 'checked', finalUrl, links: result.links };
}
