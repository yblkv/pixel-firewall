import { MAXIMUM_LINK_DEPTH, MAXIMUM_QUERY_VARIANTS_PER_PATH } from './crawl-limits.js';
import type { SkippedAddress } from './site-types.js';
import type { AddressVerdict } from './url-rules.js';
import { pageKeyOf, shortenAddress, siteKeyOf } from './url-rules.js';

export interface QueuedPage {
  readonly url: URL;
  readonly depth: number;
}

export interface CrawlFrontier {
  // Takes one link of a checked page. A skipped link is written to the skipped list once, with its reason.
  offer(verdict: AddressVerdict, depth: number): void;
  // The next page to check, in breadth-first order: the pages nearest to the start come first.
  next(): QueuedPage | undefined;
  readonly queuedCount: number;
  // True the first time a page is seen at its final address. Two addresses that redirect to one page
  // are one page, so only the first one is checked.
  claimFinalPage(finalUrl: URL): boolean;
}

interface FrontierOptions {
  readonly siteKey: string;
  readonly isAllowedByRobots: (url: URL) => boolean;
  // Shared with the crawl, so every skipped address ends up in the result.
  readonly skippedAddresses: SkippedAddress[];
}

// Decides which links become pages to check. The order of the checks matters: each address is
// remembered after its first decision, so the same link found on many pages is judged once.
export function createCrawlFrontier(options: FrontierOptions): CrawlFrontier {
  const queue: QueuedPage[] = [];
  const seenKeys = new Set<string>();
  const finalPageKeys = new Set<string>();
  // The different query strings queued for each path, to stop endless calendars and filters.
  const queryVariantsByPath = new Map<string, Set<string>>();

  function skip(url: string, reason: SkippedAddress['reason'], detail: string): void {
    options.skippedAddresses.push({ url, reason, detail });
  }

  function offerAccepted(url: URL, depth: number): void {
    if (siteKeyOf(url) !== options.siteKey) {
      skip(shortenAddress(url.href), 'other-site', `another site: ${url.hostname}`);
      return;
    }
    if (depth > MAXIMUM_LINK_DEPTH) {
      skip(
        shortenAddress(url.href),
        'limit',
        `more than ${MAXIMUM_LINK_DEPTH} steps from the start page`,
      );
      return;
    }
    if (!options.isAllowedByRobots(url)) {
      skip(shortenAddress(url.href), 'robots', 'robots.txt does not allow it');
      return;
    }
    const queryVariants = queryVariantsByPath.get(url.pathname) ?? new Set<string>();
    if (!queryVariants.has(url.search)) {
      if (queryVariants.size >= MAXIMUM_QUERY_VARIANTS_PER_PATH) {
        skip(
          shortenAddress(url.href),
          'limit',
          `more than ${MAXIMUM_QUERY_VARIANTS_PER_PATH} query variants of this path`,
        );
        return;
      }
      queryVariants.add(url.search);
      queryVariantsByPath.set(url.pathname, queryVariants);
    }
    queue.push({ url, depth });
  }

  return {
    offer(verdict, depth) {
      if (verdict.kind === 'skipped') {
        // The key is the reason and the shown address, so a skipped link is written once.
        const skippedKey = `skip|${verdict.reason}|${verdict.shownUrl}`;
        if (!seenKeys.has(skippedKey)) {
          seenKeys.add(skippedKey);
          skip(verdict.shownUrl, verdict.reason, verdict.detail);
        }
        return;
      }
      const pageKey = `page|${pageKeyOf(verdict.url)}`;
      if (seenKeys.has(pageKey)) {
        return;
      }
      seenKeys.add(pageKey);
      offerAccepted(verdict.url, depth);
    },
    next() {
      return queue.shift();
    },
    get queuedCount() {
      return queue.length;
    },
    claimFinalPage(finalUrl) {
      const key = pageKeyOf(finalUrl);
      if (finalPageKeys.has(key)) {
        return false;
      }
      finalPageKeys.add(key);
      // A link that leads to this page later is not a new page: it was checked already.
      seenKeys.add(`page|${key}`);
      return true;
    },
  };
}
