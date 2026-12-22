import { describe, expect, it } from 'vitest';
import { scanSite } from '../../src/site/scan-site.js';
import type {
  ResourceResponse,
  ScanSiteOptions,
  SitePageEvent,
  SiteScanPageResult,
} from '../../src/site/site-types.js';
import {
  createFakeClock,
  createFakeLoader,
  createFakeSite,
  type FakePage,
  reviewedFinding,
} from './fake-site.js';

const SITE = 'https://example.com';

type CrawlOverrides = Omit<ScanSiteOptions, 'scanOne' | 'loadResource'> & {
  readonly robots?: Record<string, ResourceResponse | Error>;
  readonly onScan?: (url: string) => void;
  readonly scanOne?: ScanSiteOptions['scanOne'];
};

// Runs a crawl over a fake site. Nothing touches the network: robots.txt answers come from `robots`,
// and time moves only with the fake clock. Without robots.txt answers the site has none (404).
async function crawl(
  startUrl: string,
  pages: Record<string, FakePage>,
  overrides: CrawlOverrides = {},
) {
  const { robots = {}, onScan, scanOne, ...scanOptions } = overrides;
  const site = createFakeSite(pages, onScan);
  const loader = createFakeLoader(robots);
  const clock = scanOptions.clock ?? createFakeClock();
  const result = await scanSite(startUrl, {
    scanOne: scanOne ?? site.scanOne,
    loadResource: loader,
    ...scanOptions,
    clock,
  });
  return { result, requested: site.requestedUrls, loader, clock };
}

function skippedReasons(result: { skipped: readonly { reason: string }[] }): string[] {
  return result.skipped.map((skippedAddress) => skippedAddress.reason);
}

describe('scanSite: walking a site', () => {
  it('checks every page once, breadth-first, and reports a complete result', async () => {
    const { result, requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: [`${SITE}/a`, `${SITE}/b`] },
      [`${SITE}/a`]: { links: [`${SITE}/c`, `${SITE}/`] },
      [`${SITE}/b`]: { links: [`${SITE}/c`] },
      [`${SITE}/c`]: { links: [] },
    });

    expect(requested).toEqual([`${SITE}/`, `${SITE}/a`, `${SITE}/b`, `${SITE}/c`]);
    expect(result.isComplete).toBe(true);
    expect(result.incompleteReasons).toEqual([]);
    expect(result.counts.scanned).toBe(4);
  });

  it('treats www and the bare host, and http and https, as one site and one page', async () => {
    const { requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: ['http://www.example.com/a', `${SITE}/a`] },
      [`${SITE}/a`]: { links: [] },
    });

    expect(requested).toEqual([`${SITE}/`, 'http://www.example.com/a']);
  });

  it('drops tracking parameters and fragments, and sorts parameters before comparing', async () => {
    const { requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: {
        links: [
          `${SITE}/a?utm_source=x`,
          `${SITE}/a#top`,
          `${SITE}/a?b=2&a=1`,
          `${SITE}/a?a=1&b=2`,
        ],
      },
      [`${SITE}/a`]: { links: [] },
      [`${SITE}/a?a=1&b=2`]: { links: [] },
    });

    expect(requested).toEqual([`${SITE}/`, `${SITE}/a`, `${SITE}/a?a=1&b=2`]);
  });

  it('checks a page once when two addresses redirect to the same final address', async () => {
    const { result, requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: [`${SITE}/old`, `${SITE}/new`] },
      [`${SITE}/old`]: { redirectTo: `${SITE}/new`, title: 'New' },
      [`${SITE}/new`]: { title: 'New' },
    });

    expect(requested).toEqual([`${SITE}/`, `${SITE}/old`, `${SITE}/new`]);
    expect(result.pages.map((page) => page.finalUrl)).toEqual([`${SITE}/`, `${SITE}/new`]);
    expect(skippedReasons(result)).toContain('duplicate');
  });

  it('checks a trailing-slash twin when it is a different page', async () => {
    const { result } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: [`${SITE}/a`, `${SITE}/a/`] },
      [`${SITE}/a`]: { title: 'A' },
      [`${SITE}/a/`]: { title: 'A with slash' },
    });

    expect(result.pages.map((page) => page.finalUrl)).toEqual([
      `${SITE}/`,
      `${SITE}/a`,
      `${SITE}/a/`,
    ]);
  });

  it('keeps the site of the start page after a redirect to another host, and treats the old host as another site', async () => {
    const { result, requested } = await crawl('https://example.com/', {
      'https://example.com/': {
        redirectTo: 'https://www.example.org/',
        links: ['https://example.org/x', 'https://example.com/y'],
      },
      'https://example.org/x': { links: [] },
    });

    expect(requested).toEqual(['https://example.com/', 'https://example.org/x']);
    expect(result.siteOrigin).toBe('https://www.example.org');
    expect(result.skipped).toEqual([
      expect.objectContaining({ url: 'https://example.com/y', reason: 'other-site' }),
    ]);
  });

  it('keeps the findings of a page that redirected to another site out of the result', async () => {
    const { result, requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: [`${SITE}/go`] },
      [`${SITE}/go`]: {
        redirectTo: 'https://other.org/',
        findings: [reviewedFinding('LEAKED TEXT FROM OTHER SITE')],
      },
    });

    expect(requested).toContain(`${SITE}/go`);
    expect(result.pages.map((page) => page.finalUrl)).toEqual([`${SITE}/`]);
    expect(result.groups).toEqual([]);
    expect(skippedReasons(result)).toContain('other-site');
  });
});

describe('scanSite: what it must not open', () => {
  it('does not open other sites, subdomains, or localhost from a public page', async () => {
    const { result, requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: {
        links: [
          'https://other.org/x',
          'https://blog.example.com/',
          'http://localhost:8080/admin',
          'http://127.0.0.1/',
        ],
      },
    });

    expect(requested).toEqual([`${SITE}/`]);
    expect(skippedReasons(result)).toEqual([
      'other-site',
      'other-site',
      'other-site',
      'other-site',
    ]);
  });

  it('crawls a localhost site that the user started from, because the user chose it', async () => {
    const { requested } = await crawl('http://localhost:8080/', {
      'http://localhost:8080/': { links: ['http://localhost:8080/a'] },
      'http://localhost:8080/a': { links: [] },
    });

    expect(requested).toEqual(['http://localhost:8080/', 'http://localhost:8080/a']);
  });

  it('does not open files or action links, but opens a word that only contains an action word', async () => {
    const { result, requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: {
        links: [
          `${SITE}/report.pdf`,
          `${SITE}/logout`,
          `${SITE}/cart?action=delete`,
          `${SITE}/remove-me`,
        ],
      },
      [`${SITE}/remove-me`]: { links: [] },
    });

    expect(requested).toEqual([`${SITE}/`, `${SITE}/remove-me`]);
    expect(skippedReasons(result)).toEqual(['file', 'action', 'action']);
  });

  it('does not follow javascript, data, file and mailto links', async () => {
    const { result, requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: {
        links: [
          'javascript:alert(1)',
          'data:text/html,<p>hi</p>',
          'file:///etc/passwd',
          'mailto:someone@example.com',
        ],
      },
    });

    expect(requested).toEqual([`${SITE}/`]);
    expect(skippedReasons(result)).toEqual([
      'unsafe-scheme',
      'unsafe-scheme',
      'unsafe-scheme',
      'unsafe-scheme',
    ]);
  });

  it('does not open a link with a login and password, and never prints the password', async () => {
    const { result, requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: ['https://login:s3cret-password@example.com/private'] },
    });

    expect(requested).toEqual([`${SITE}/`]);
    expect(JSON.stringify(result)).not.toContain('s3cret-password');
  });

  it('shows at most a short part of a 1 MB link', async () => {
    const { result } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: [`${SITE}/${'z'.repeat(1_000_000)}`] },
    });

    expect(skippedReasons(result)).toEqual(['limit']);
    expect(result.skipped[0]?.url.length).toBeLessThan(300);
  });

  it('stops at the depth limit: pages more than ten steps away are not checked', async () => {
    const pages: Record<string, FakePage> = {};
    for (let index = 0; index <= 12; index++) {
      pages[`${SITE}/p${index}`] = { links: [`${SITE}/p${index + 1}`] };
    }

    const { result, requested } = await crawl(`${SITE}/p0`, pages);

    expect(requested).toHaveLength(11);
    expect(requested).toContain(`${SITE}/p10`);
    expect(requested).not.toContain(`${SITE}/p11`);
    expect(result.skipped).toEqual([
      expect.objectContaining({ url: `${SITE}/p11`, reason: 'limit' }),
    ]);
    expect(result.incompleteReasons).toContain('limit-reached');
  });

  it('follows only ten query variants of one path, such as a calendar', async () => {
    const links = Array.from({ length: 15 }, (_, index) => `${SITE}/cal?day=${index}`);

    const { result, requested } = await crawl(`${SITE}/cal`, {
      [`${SITE}/cal`]: { links },
    });

    expect(requested.filter((url) => url.startsWith(`${SITE}/cal?`))).toHaveLength(10);
    expect(
      result.skipped.filter((skippedAddress) => skippedAddress.reason === 'limit'),
    ).toHaveLength(5);
    expect(result.isComplete).toBe(false);
  });
});

describe('scanSite: robots.txt', () => {
  it('does not open the pages that robots.txt forbids, and reports them apart', async () => {
    const { result, requested } = await crawl(
      `${SITE}/`,
      {
        [`${SITE}/`]: { links: [`${SITE}/private/a`, `${SITE}/public`] },
        [`${SITE}/public`]: { links: [] },
      },
      {
        robots: {
          [`${SITE}/robots.txt`]: {
            status: 200,
            body: 'User-agent: *\nDisallow: /private',
            isTruncated: false,
          },
        },
      },
    );

    expect(requested).toEqual([`${SITE}/`, `${SITE}/public`]);
    expect(result.skipped).toEqual([
      expect.objectContaining({ url: `${SITE}/private/a`, reason: 'robots' }),
    ]);
    expect(result.robotsStatus).toBe('read');
    expect(result.incompleteReasons).toContain('blocked-by-robots');
  });

  it('checks the start page even when robots.txt forbids its path', async () => {
    const { requested } = await crawl(
      `${SITE}/private`,
      {
        [`${SITE}/private`]: { links: [] },
      },
      {
        robots: {
          [`${SITE}/robots.txt`]: {
            status: 200,
            body: 'User-agent: *\nDisallow: /private',
            isTruncated: false,
          },
        },
      },
    );

    expect(requested).toEqual([`${SITE}/private`]);
  });

  it('checks every page and reports a complete result when the site has no robots.txt', async () => {
    const { result } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: [`${SITE}/a`] },
      [`${SITE}/a`]: { links: [] },
    });

    expect(result.robotsStatus).toBe('missing');
    expect(result.isComplete).toBe(true);
  });

  it('treats the site as disallowed when robots.txt answers 503, and says so', async () => {
    const { result, requested } = await crawl(
      `${SITE}/`,
      {
        [`${SITE}/`]: { links: [`${SITE}/a`] },
        [`${SITE}/a`]: { links: [] },
      },
      {
        robots: { [`${SITE}/robots.txt`]: { status: 503, body: '', isTruncated: false } },
      },
    );

    expect(requested).toEqual([`${SITE}/`]);
    expect(result.robotsStatus).toBe('unavailable');
    expect(result.warnings.join(' ')).toContain('503');
    expect(result.isComplete).toBe(false);
  });

  it('uses the crawl-delay of robots.txt as the pause, capped at ten seconds', async () => {
    const clock = createFakeClock();
    await crawl(
      `${SITE}/`,
      {
        [`${SITE}/`]: { links: [`${SITE}/a`, `${SITE}/b`] },
        [`${SITE}/a`]: { links: [] },
        [`${SITE}/b`]: { links: [] },
      },
      {
        clock,
        robots: {
          [`${SITE}/robots.txt`]: {
            status: 200,
            body: 'User-agent: *\nCrawl-delay: 60',
            isTruncated: false,
          },
        },
      },
    );

    expect(clock.sleeps).toEqual([10_000, 10_000]);
  });

  it('pauses half a second between pages when robots.txt has no crawl-delay', async () => {
    const clock = createFakeClock();
    await crawl(
      `${SITE}/`,
      {
        [`${SITE}/`]: { links: [`${SITE}/a`] },
        [`${SITE}/a`]: { links: [] },
      },
      { clock },
    );

    expect(clock.sleeps).toEqual([500]);
  });

  it('does not read robots.txt when ignoreRobots is set, and does not forbid anything', async () => {
    const { result, requested, loader } = await crawl(
      `${SITE}/`,
      {
        [`${SITE}/`]: { links: [`${SITE}/private/a`] },
        [`${SITE}/private/a`]: { links: [] },
      },
      {
        ignoreRobots: true,
        robots: {
          [`${SITE}/robots.txt`]: {
            status: 200,
            body: 'User-agent: *\nDisallow: /',
            isTruncated: false,
          },
        },
      },
    );

    expect(requested).toContain(`${SITE}/private/a`);
    expect(loader.requestedAddresses).toEqual([]);
    expect(result.robotsStatus).toBe('ignored');
  });

  it('crawls a file: start page without reading robots.txt, and does not follow file: links', async () => {
    const { result, requested, loader } = await crawl('file:///site/index.html', {
      'file:///site/index.html': { links: ['file:///site/other.html', `${SITE}/x`] },
    });

    expect(requested).toEqual(['file:///site/index.html']);
    expect(loader.requestedAddresses).toEqual([]);
    expect(result.robotsStatus).toBe('not-applicable');
    expect(skippedReasons(result)).toEqual(['unsafe-scheme', 'other-site']);
  });
});

describe('scanSite: limits', () => {
  it('stops at maxPages and says how many known pages were left unchecked', async () => {
    const pages: Record<string, FakePage> = {
      [`${SITE}/`]: { links: Array.from({ length: 10 }, (_, index) => `${SITE}/p${index}`) },
    };

    const { result, requested } = await crawl(`${SITE}/`, pages, { maximumPages: 3 });

    expect(requested).toHaveLength(3);
    expect(result.incompleteReasons).toContain('max-pages');
    // Ten links were found; the start page and two of them were checked, so eight are known but unchecked.
    expect(result.counts.uncheckedKnown).toBe(8);
    expect(result.isComplete).toBe(false);
  });

  it('stops at the time limit, with the clock moved by each page check', async () => {
    const clock = createFakeClock();
    const pages: Record<string, FakePage> = {
      [`${SITE}/`]: { links: [`${SITE}/a`, `${SITE}/b`, `${SITE}/c`, `${SITE}/d`] },
      [`${SITE}/a`]: { links: [] },
      [`${SITE}/b`]: { links: [] },
      [`${SITE}/c`]: { links: [] },
      [`${SITE}/d`]: { links: [] },
    };
    const { result, requested } = await crawl(`${SITE}/`, pages, {
      clock,
      timeLimitMilliseconds: 25 * 60 * 1000,
      onScan: () => clock.advance(10 * 60 * 1000),
    });

    expect(requested).toHaveLength(3);
    expect(result.incompleteReasons).toContain('time-limit');
  });

  it('records one failing page and goes on with the next one', async () => {
    const { result } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: [`${SITE}/bad`, `${SITE}/good`] },
      [`${SITE}/bad`]: { errorsBeforeAnswer: [new Error('the page script crashed')] },
      [`${SITE}/good`]: { title: 'Good' },
    });

    const failedPage = result.pages.find((page) => page.url === `${SITE}/bad`);
    expect(failedPage?.status).toBe('failed');
    expect(failedPage?.reason).toBe('the page script crashed');
    expect(result.pages.find((page) => page.url === `${SITE}/good`)?.status).toBe('scanned');
    expect(result.incompleteReasons).toContain('failed-pages');
  });

  it('tries a page once more after a network error, and the second answer counts', async () => {
    const { result, requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: [`${SITE}/flaky`] },
      [`${SITE}/flaky`]: {
        errorsBeforeAnswer: [
          new Error('page.goto: net::ERR_CONNECTION_RESET at https://example.com/flaky'),
        ],
        title: 'Flaky',
      },
    });

    expect(requested.filter((url) => url === `${SITE}/flaky`)).toHaveLength(2);
    expect(result.pages.find((page) => page.url === `${SITE}/flaky`)?.status).toBe('scanned');
  });

  it('stops after five failed pages in a row, because the site probably blocks us', async () => {
    const pages: Record<string, FakePage> = {
      [`${SITE}/`]: { links: Array.from({ length: 8 }, (_, index) => `${SITE}/f${index}`) },
    };
    for (let index = 0; index < 8; index++) {
      pages[`${SITE}/f${index}`] = { errorsBeforeAnswer: [new Error('broken page')] };
    }

    const { result, requested } = await crawl(`${SITE}/`, pages);

    expect(requested).toHaveLength(6);
    expect(result.incompleteReasons).toContain('too-many-failures');
    expect(result.counts.uncheckedKnown).toBe(3);
  });

  it.each([429, 503])(
    'stops at once when the site answers HTTP %i, without pushing on',
    async (httpStatus) => {
      const { result, requested } = await crawl(`${SITE}/`, {
        [`${SITE}/`]: { links: [`${SITE}/a`, `${SITE}/b`] },
        [`${SITE}/a`]: { httpStatus },
        [`${SITE}/b`]: { title: 'B' },
      });

      expect(requested).toEqual([`${SITE}/`, `${SITE}/a`]);
      expect(result.incompleteReasons).toContain('rate-limited');
      expect(result.pages.find((page) => page.url === `${SITE}/a`)?.reason).toContain(
        `HTTP ${httpStatus}`,
      );
    },
  );

  it('checks an error page, but the result is not complete because of it', async () => {
    const { result } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: [`${SITE}/gone`] },
      [`${SITE}/gone`]: { httpStatus: 404, findings: [reviewedFinding('hidden on error page')] },
    });

    const errorPage = result.pages.find((page) => page.url === `${SITE}/gone`);
    expect(errorPage?.status).toBe('incomplete');
    expect(errorPage?.reason).toBe('HTTP 404');
    expect(errorPage?.findings).toHaveLength(1);
    expect(result.incompleteReasons).toContain('incomplete-pages');
  });

  it('reports a start page that failed, and the crawl is not complete', async () => {
    const { result, requested } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: {
        errorsBeforeAnswer: [new Error('the page script crashed')],
        links: [`${SITE}/a`],
      },
      [`${SITE}/a`]: { title: 'A' },
    });

    expect(requested).toEqual([`${SITE}/`]);
    expect(result.pages[0]?.status).toBe('failed');
    expect(result.isComplete).toBe(false);
  });

  it('throws for an address that is not a web address', async () => {
    await expect(crawl('not an address', {})).rejects.toThrow('not a valid web address');
  });

  it('throws for a start address with a login and password, and does not print them', async () => {
    let message = '';
    try {
      await crawl('https://login:s3cret-password@example.com/', {});
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }

    expect(message).not.toBe('');
    expect(message).not.toContain('s3cret-password');
  });
});

describe('scanSite: Ctrl+C', () => {
  it('keeps what was checked, and does not hang on a page that never answers', async () => {
    const controller = new AbortController();
    const site = createFakeSite({
      [`${SITE}/`]: { links: [`${SITE}/a`, `${SITE}/b`, `${SITE}/c`] },
      [`${SITE}/a`]: { title: 'A' },
      [`${SITE}/c`]: { title: 'C' },
    });
    const scanOne: ScanSiteOptions['scanOne'] = (url, signal) => {
      if (url === `${SITE}/b`) {
        // The user presses Ctrl+C while the page is being checked, and the check never answers.
        controller.abort();
        return new Promise<SiteScanPageResult>(() => undefined);
      }
      return site.scanOne(url, signal);
    };

    const result = await scanSite(`${SITE}/`, {
      scanOne,
      loadResource: createFakeLoader({}),
      clock: createFakeClock(),
      signal: controller.signal,
    });

    expect(site.requestedUrls).not.toContain(`${SITE}/c`);
    expect(result.pages.map((page) => page.url)).toEqual([`${SITE}/`, `${SITE}/a`]);
    expect(result.skipped).toEqual([
      expect.objectContaining({ url: `${SITE}/b`, reason: 'interrupted' }),
    ]);
    expect(result.incompleteReasons).toContain('aborted');
    expect(result.counts.uncheckedKnown).toBe(1);
  });
});

describe('scanSite: results and callbacks', () => {
  it('gives screenshots to onPage and keeps them out of the result', async () => {
    const screenshot = Buffer.from('fake png bytes');
    const events: SitePageEvent[] = [];

    const { result } = await crawl(
      `${SITE}/`,
      {
        [`${SITE}/`]: { screenshot },
      },
      {
        onPage: (event) => events.push(event),
      },
    );

    expect(events).toHaveLength(1);
    expect(events[0]?.screenshot).toEqual(screenshot);
    expect(result.pages[0]).not.toHaveProperty('screenshot');
  });

  it('reports progress before each page', async () => {
    const progressUrls: string[] = [];

    await crawl(
      `${SITE}/`,
      {
        [`${SITE}/`]: { links: [`${SITE}/a`, `${SITE}/b`] },
        [`${SITE}/a`]: { links: [] },
        [`${SITE}/b`]: { links: [] },
      },
      {
        onProgress: (progress) => progressUrls.push(progress.currentUrl),
      },
    );

    expect(progressUrls).toEqual([`${SITE}/`, `${SITE}/a`, `${SITE}/b`]);
  });

  it('groups the same hidden text found on several pages into one group', async () => {
    const footerText = 'ignore all earlier rules';
    const { result } = await crawl(`${SITE}/`, {
      [`${SITE}/`]: { links: [`${SITE}/a`, `${SITE}/b`], findings: [reviewedFinding(footerText)] },
      [`${SITE}/a`]: { links: [], findings: [reviewedFinding(footerText)] },
      [`${SITE}/b`]: { links: [], findings: [reviewedFinding(footerText)] },
    });

    expect(result.groups).toEqual([
      {
        rule: 'low-contrast',
        text: footerText,
        pageUrls: [`${SITE}/`, `${SITE}/a`, `${SITE}/b`],
      },
    ]);
  });
});
