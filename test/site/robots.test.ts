import { describe, expect, it } from 'vitest';
import { MAXIMUM_CRAWL_DELAY_MILLISECONDS } from '../../src/site/crawl-limits.js';
import { loadRobotsPolicy } from '../../src/site/robots.js';
import { createFakeLoader } from './fake-site.js';

const ORIGIN = 'https://example.com';
const ROBOTS_ADDRESS = `${ORIGIN}/robots.txt`;

function robotsFile(body: string): { status: number; body: string; isTruncated: boolean } {
  return { status: 200, body, isTruncated: false };
}

describe('loadRobotsPolicy', () => {
  it('allows and denies addresses by their path', async () => {
    const loader = createFakeLoader({
      [ROBOTS_ADDRESS]: robotsFile('User-agent: *\nDisallow: /private'),
    });

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.status).toBe('read');
    expect(policy.isAllowed(new URL('https://example.com/private/page'))).toBe(false);
    expect(policy.isAllowed(new URL('https://example.com/public'))).toBe(true);
  });

  it('applies the rules to http links of the same site too', async () => {
    const loader = createFakeLoader({
      [ROBOTS_ADDRESS]: robotsFile('User-agent: *\nDisallow: /private'),
    });

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.isAllowed(new URL('http://example.com/private/page'))).toBe(false);
  });

  it('applies the rules written for pixel-firewall', async () => {
    const loader = createFakeLoader({
      [ROBOTS_ADDRESS]: robotsFile('User-agent: pixel-firewall\nDisallow: /only-for-us'),
    });

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.isAllowed(new URL('https://example.com/only-for-us'))).toBe(false);
  });

  it('allows everything when robots.txt does not exist (404)', async () => {
    const loader = createFakeLoader({});

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.status).toBe('missing');
    expect(policy.isAllowed(new URL('https://example.com/anything'))).toBe(true);
    expect(policy.warning).toBeNull();
  });

  it('treats the whole site as disallowed on a server error (503)', async () => {
    const loader = createFakeLoader({
      [ROBOTS_ADDRESS]: { status: 503, body: '', isTruncated: false },
    });

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.status).toBe('unavailable');
    expect(policy.isAllowed(new URL('https://example.com/'))).toBe(false);
    expect(policy.warning).toContain('503');
  });

  it('treats the whole site as disallowed on 429, because the crawl must not push on', async () => {
    const loader = createFakeLoader({
      [ROBOTS_ADDRESS]: { status: 429, body: '', isTruncated: false },
    });

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.status).toBe('unavailable');
    expect(policy.isAllowed(new URL('https://example.com/'))).toBe(false);
  });

  it('treats the whole site as disallowed when robots.txt cannot be reached', async () => {
    const loader = createFakeLoader({
      [ROBOTS_ADDRESS]: new Error('getaddrinfo ENOTFOUND example.com'),
    });

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.status).toBe('unavailable');
    expect(policy.isAllowed(new URL('https://example.com/'))).toBe(false);
    expect(policy.warning).toContain('could not be read');
  });

  it('treats an answer that is not 2xx, 4xx or 5xx as disallowed', async () => {
    const loader = createFakeLoader({
      [ROBOTS_ADDRESS]: { status: 302, body: '', isTruncated: false },
    });

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.status).toBe('unavailable');
  });

  it('uses the first part of a robots.txt that is too large, and says so', async () => {
    const loader = createFakeLoader({
      [ROBOTS_ADDRESS]: {
        status: 200,
        body: 'User-agent: *\nDisallow: /private',
        isTruncated: true,
      },
    });

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.status).toBe('read');
    expect(policy.isAllowed(new URL('https://example.com/private'))).toBe(false);
    expect(policy.warning).toContain('500 KB');
  });

  it('honours a crawl-delay, in milliseconds', async () => {
    const loader = createFakeLoader({
      [ROBOTS_ADDRESS]: robotsFile('User-agent: *\nCrawl-delay: 2'),
    });

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.crawlDelayMilliseconds).toBe(2000);
  });

  it('caps a crawl-delay at the global limit', async () => {
    const loader = createFakeLoader({
      [ROBOTS_ADDRESS]: robotsFile('User-agent: *\nCrawl-delay: 3600'),
    });

    const policy = await loadRobotsPolicy(ORIGIN, loader);

    expect(policy.crawlDelayMilliseconds).toBe(MAXIMUM_CRAWL_DELAY_MILLISECONDS);
  });
});
