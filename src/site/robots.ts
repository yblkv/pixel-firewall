import robotsParser from 'robots-parser';
import { MAXIMUM_CRAWL_DELAY_MILLISECONDS, ROBOTS_USER_AGENT } from './crawl-limits.js';
import type { ResourceLoader, ResourceResponse, RobotsStatus } from './site-types.js';

export interface RobotsPolicy {
  readonly status: RobotsStatus;
  // A fact the reader should know, for example a truncated file. Null when nothing needs saying.
  readonly warning: string | null;
  // Crawl-delay from robots.txt in milliseconds, capped. Zero when there is none.
  readonly crawlDelayMilliseconds: number;
  // True when the crawl may open this address.
  isAllowed(url: URL): boolean;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

// A policy that allows everything, for a crawl that does not read robots.txt.
export function createOpenPolicy(
  status: 'ignored' | 'not-applicable' | 'not-loaded',
): RobotsPolicy {
  return {
    status,
    warning: null,
    crawlDelayMilliseconds: 0,
    isAllowed: () => true,
  };
}

// RFC 9309: when robots.txt cannot be read because of a server error or the network, the whole site
// counts as disallowed. This is the careful choice: the crawl then says what it did not check.
function createDenyAllPolicy(warning: string): RobotsPolicy {
  return {
    status: 'unavailable',
    warning,
    crawlDelayMilliseconds: 0,
    isAllowed: () => false,
  };
}

function interpretAnswer(
  robotsAddress: string,
  siteOrigin: string,
  response: ResourceResponse,
): RobotsPolicy {
  // A 429 is a request to slow down, so it counts as a server error here: the crawl does not push on.
  if (response.status === 429 || response.status >= 500) {
    return createDenyAllPolicy(
      `robots.txt answered with HTTP ${response.status}; the site is treated as disallowed (RFC 9309)`,
    );
  }
  if (response.status < 200 || (response.status >= 300 && response.status < 400)) {
    return createDenyAllPolicy(
      `robots.txt answered with an unexpected HTTP status ${response.status}; the site is treated as disallowed`,
    );
  }
  if (response.status >= 400) {
    // RFC 9309: a client error such as 404 means there are no rules, so everything may be opened.
    return { status: 'missing', warning: null, crawlDelayMilliseconds: 0, isAllowed: () => true };
  }

  const parser = robotsParser(robotsAddress, response.body);
  const origin = new URL(siteOrigin).origin;
  const crawlDelaySeconds = parser.getCrawlDelay(ROBOTS_USER_AGENT) ?? 0;
  return {
    status: 'read',
    warning: response.isTruncated
      ? 'robots.txt is larger than 500 KB; only its beginning was used'
      : null,
    crawlDelayMilliseconds: Math.min(
      Math.round(crawlDelaySeconds * 1000),
      MAXIMUM_CRAWL_DELAY_MILLISECONDS,
    ),
    // The parser answers for one origin only, so the path is checked with the site's origin. That way
    // http and https links of one site get the same answer.
    isAllowed: (url) =>
      parser.isAllowed(`${origin}${url.pathname}${url.search}`, ROBOTS_USER_AGENT) === true,
  };
}

// Reads robots.txt of the site and turns it into a policy. A failed download is never ignored silently:
// the warning says what happened.
export async function loadRobotsPolicy(
  siteOrigin: string,
  loadResource: ResourceLoader,
): Promise<RobotsPolicy> {
  const robotsAddress = new URL('/robots.txt', siteOrigin).href;
  let response: ResourceResponse;
  try {
    response = await loadResource(robotsAddress);
  } catch (error) {
    return createDenyAllPolicy(
      `robots.txt could not be read (${describeError(error)}); the site is treated as disallowed`,
    );
  }
  return interpretAnswer(robotsAddress, siteOrigin, response);
}
