import type { Box } from '../core/finding.js';
import type { ReviewedFinding } from '../pixels/types.js';
import type { CrawlClock } from './clock.js';

// What the crawl needs from one page check. ScanPageResult of the page check fits this type as it is.
export interface SiteScanPageResult {
  readonly finalUrl: string;
  readonly title: string;
  readonly findings: readonly ReviewedFinding[];
  readonly isComplete: boolean;
  readonly incompleteReasons: readonly string[];
  readonly warnings: readonly string[];
  readonly links: readonly string[];
  readonly textureAreas: readonly Box[];
  // Passed to onPage only. The crawl does not keep screenshots, so a big site does not fill the memory.
  readonly screenshot: Buffer | null;
  // The HTTP status of the page answer, when the page check knows it. 429 and 503 stop the crawl.
  readonly httpStatus?: number;
}

// The answer to a download of robots.txt or any other small text file.
export interface ResourceResponse {
  readonly status: number;
  readonly body: string;
  // True when the file was longer than the limit and only its beginning was read.
  readonly isTruncated: boolean;
}

// Downloads one small text file. The real one is createHttpLoader; tests pass their own.
export type ResourceLoader = (address: string) => Promise<ResourceResponse>;

// Why an address was not checked. Some reasons are deliberate (files, actions, other sites), others
// mean the crawl did not see everything it should have (robots, limit).
export type SkipReason =
  | 'robots'
  | 'file'
  | 'action'
  | 'other-site'
  | 'unsafe-scheme'
  | 'credentials'
  | 'invalid'
  | 'limit'
  | 'duplicate'
  | 'interrupted';

export interface SkippedAddress {
  // Shortened, and without a login and password.
  readonly url: string;
  readonly reason: SkipReason;
  readonly detail: string;
}

export type PageStatus = 'scanned' | 'incomplete' | 'failed';

export interface SitePageRecord {
  // The address the crawl asked for.
  readonly url: string;
  // The address the page ended on after redirects. Findings are attributed to this address.
  readonly finalUrl: string;
  readonly depth: number;
  readonly title: string;
  readonly status: PageStatus;
  // Why the page is incomplete or failed. Null for a fully checked page.
  readonly reason: string | null;
  readonly findings: readonly ReviewedFinding[];
  readonly textureAreas: readonly Box[];
  readonly warnings: readonly string[];
}

// The same finding (rule and text) found on several pages, for example in a footer or a menu.
export interface FindingGroup {
  readonly rule: string;
  readonly text: string;
  readonly pageUrls: readonly string[];
}

// 'not-loaded': the crawl stopped before it needed robots.txt, so it was not downloaded.
export type RobotsStatus =
  'ignored' | 'not-applicable' | 'not-loaded' | 'missing' | 'read' | 'unavailable';

// Why a crawl is not complete. Empty when every page of the site was checked.
export type IncompleteReason =
  | 'max-pages'
  | 'time-limit'
  | 'aborted'
  | 'rate-limited'
  | 'too-many-failures'
  | 'failed-pages'
  | 'incomplete-pages'
  | 'blocked-by-robots'
  | 'limit-reached';

export interface SiteScanCounts {
  readonly scanned: number;
  readonly incomplete: number;
  readonly failed: number;
  readonly skipped: number;
  // Pages found on the site but not checked, because the crawl stopped first.
  readonly uncheckedKnown: number;
}

export interface SiteScanResult {
  readonly startUrl: string;
  // Origin of the start page after redirects, the site the crawl stayed on.
  readonly siteOrigin: string;
  readonly pages: readonly SitePageRecord[];
  readonly skipped: readonly SkippedAddress[];
  readonly groups: readonly FindingGroup[];
  readonly counts: SiteScanCounts;
  readonly robotsStatus: RobotsStatus;
  readonly warnings: readonly string[];
  readonly isComplete: boolean;
  readonly incompleteReasons: readonly IncompleteReason[];
  readonly elapsedMilliseconds: number;
}

export interface SiteScanProgress {
  readonly checkedCount: number;
  readonly queuedCount: number;
  readonly currentUrl: string;
}

export interface SitePageEvent {
  readonly page: SitePageRecord;
  // The full-page PNG, when the page check made one. Not kept in the result.
  readonly screenshot: Buffer | null;
}

export interface ScanSiteOptions {
  // Checks one page. The caller binds the browser and OCR engine here. The signal is aborted on Ctrl+C.
  readonly scanOne: (url: string, signal: AbortSignal) => Promise<SiteScanPageResult>;
  readonly maximumPages?: number;
  readonly timeLimitMilliseconds?: number;
  // Only for the site the user owns. Skips the check of robots.txt.
  readonly ignoreRobots?: boolean;
  readonly signal?: AbortSignal;
  // Downloads robots.txt. Default: a real HTTP download with the limits from crawl-limits.ts.
  readonly loadResource?: ResourceLoader;
  readonly clock?: CrawlClock;
  readonly onProgress?: (progress: SiteScanProgress) => void;
  readonly onPage?: (event: SitePageEvent) => void;
}
