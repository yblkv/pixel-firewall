import type { HiddenTextRule } from '../../src/core/finding.js';
import type { ReviewedFinding } from '../../src/pixels/types.js';
import type { CrawlClock } from '../../src/site/clock.js';
import type {
  ResourceLoader,
  ResourceResponse,
  SiteScanPageResult,
} from '../../src/site/site-types.js';

// One page of the fake site. Everything is optional, so a test lists only what it needs.
export interface FakePage {
  readonly links?: readonly string[];
  readonly title?: string;
  readonly findings?: readonly ReviewedFinding[];
  // The address the page ends on, as if the server redirected.
  readonly redirectTo?: string;
  readonly httpStatus?: number;
  readonly isComplete?: boolean;
  readonly screenshot?: Buffer;
  // Errors thrown by the first attempts. After them the page answers normally.
  readonly errorsBeforeAnswer?: readonly Error[];
}

// A finding as the page check reports it. The fixtures use the same type as the real check.
export function reviewedFinding(
  text: string,
  rule: HiddenTextRule = 'low-contrast',
): ReviewedFinding {
  return {
    finding: {
      channel: 'pixels',
      rule,
      text,
      isCommonUiPattern: false,
      evidence: 'contrast 1.04:1',
      box: null,
    },
    decision: { action: 'report', reason: 'report-only-mode' },
  };
}

// Pages are keyed by their full address, as the crawl requests them. A missing key answers 404.
export function createFakeSite(
  pages: Record<string, FakePage>,
  onScan?: (url: string) => void,
): {
  scanOne: (url: string, signal: AbortSignal) => Promise<SiteScanPageResult>;
  readonly requestedUrls: string[];
} {
  const requestedUrls: string[] = [];
  const attemptCounts = new Map<string, number>();
  return {
    requestedUrls,
    scanOne: async (url) => {
      requestedUrls.push(url);
      onScan?.(url);
      const page = pages[url];
      const attemptNumber = (attemptCounts.get(url) ?? 0) + 1;
      attemptCounts.set(url, attemptNumber);
      if (page === undefined) {
        return answer(url, { httpStatus: 404, isComplete: true, links: [] });
      }
      const failure = page.errorsBeforeAnswer?.[attemptNumber - 1];
      if (failure !== undefined) {
        throw failure;
      }
      return answer(url, page);
    },
  };
}

function answer(url: string, page: FakePage): SiteScanPageResult {
  return {
    finalUrl: page.redirectTo ?? url,
    title: page.title ?? '',
    findings: page.findings ?? [],
    isComplete: page.isComplete ?? true,
    incompleteReasons: page.isComplete === false ? ['truncated'] : [],
    warnings: [],
    links: page.links ?? [],
    textureAreas: [],
    screenshot: page.screenshot ?? null,
    ...(page.httpStatus === undefined ? {} : { httpStatus: page.httpStatus }),
  };
}

// Answers for robots.txt and other small files. A missing key answers 404, like a site without the file.
export function createFakeLoader(
  responses: Record<string, ResourceResponse | Error>,
): ResourceLoader & { readonly requestedAddresses: string[] } {
  const requestedAddresses: string[] = [];
  const loader = async (address: string): Promise<ResourceResponse> => {
    requestedAddresses.push(address);
    const response = responses[address];
    if (response === undefined) {
      return { status: 404, body: '', isTruncated: false };
    }
    if (response instanceof Error) {
      throw response;
    }
    return response;
  };
  return Object.assign(loader, { requestedAddresses });
}

// Time that moves only when the test moves it: a pause or a page check advances it at once.
export function createFakeClock(): CrawlClock & {
  advance(milliseconds: number): void;
  readonly sleeps: number[];
} {
  let currentTime = 0;
  const sleeps: number[] = [];
  return {
    now: () => currentTime,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      currentTime += milliseconds;
    },
    advance: (milliseconds) => {
      currentTime += milliseconds;
    },
    sleeps,
  };
}
