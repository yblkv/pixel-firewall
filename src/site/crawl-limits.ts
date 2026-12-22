// Limits of the site crawl. Each one is here with its reason, so the numbers are easy to find and change.

// Pages checked in one crawl by default. A larger site is cut here, and the result says how many pages were left.
export const DEFAULT_MAXIMUM_PAGES = 50;

// The whole crawl, by default. A page that starts before the limit may end a little after it.
export const DEFAULT_TIME_LIMIT_MILLISECONDS = 30 * 60 * 1000;

// Pause between two pages, so the site is not hammered.
export const PAUSE_BETWEEN_PAGES_MILLISECONDS = 500;

// Crawl-delay from robots.txt is honoured, but not above this, so one site cannot stall the crawl for hours.
export const MAXIMUM_CRAWL_DELAY_MILLISECONDS = 10_000;

// Five failed pages in a row usually mean the site blocks us. Going on would only add noise.
export const MAXIMUM_CONSECUTIVE_FAILURES = 5;

// A page that fails with a network error is tried this many times in total.
export const MAXIMUM_PAGE_ATTEMPTS = 2;

// Longer addresses are usually traps or junk.
export const MAXIMUM_URL_LENGTH = 2000;

// How many link steps away from the start page a page may be.
export const MAXIMUM_LINK_DEPTH = 10;

// How many different query strings of one path are followed. Calendars and filters can make endless ones.
export const MAXIMUM_QUERY_VARIANTS_PER_PATH = 10;

// Longest a robots.txt download may take.
export const ROBOTS_TIMEOUT_MILLISECONDS = 10_000;

// robots.txt is read up to this size. The standard (RFC 9309) allows a parser to stop at 500 KiB.
export const ROBOTS_MAXIMUM_BYTES = 500 * 1024;

export const MAXIMUM_REDIRECTS = 5;

// The name the crawler looks for in robots.txt rules.
export const ROBOTS_USER_AGENT = 'pixel-firewall';

// Addresses in reports are cut to this length, so a 1 MB link cannot flood the output.
export const SHOWN_ADDRESS_LENGTH = 200;
