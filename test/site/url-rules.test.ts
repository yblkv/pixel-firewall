import { describe, expect, it } from 'vitest';
import { MAXIMUM_URL_LENGTH, SHOWN_ADDRESS_LENGTH } from '../../src/site/crawl-limits.js';
import {
  checkLinkAddress,
  pageKeyOf,
  parseStartAddress,
  siteKeyOf,
} from '../../src/site/url-rules.js';

const BASE = 'https://example.com/';

describe('siteKeyOf', () => {
  it('treats www. and the bare host as one site, and http and https as one site', () => {
    expect(siteKeyOf(new URL('https://www.example.com/a'))).toBe(
      siteKeyOf(new URL('http://example.com/b')),
    );
  });

  it('keeps a different port and a different host apart', () => {
    expect(siteKeyOf(new URL('https://example.com:8443/'))).not.toBe(
      siteKeyOf(new URL('https://example.com/')),
    );
    expect(siteKeyOf(new URL('https://sub.example.com/'))).not.toBe(
      siteKeyOf(new URL('https://example.com/')),
    );
  });
});

describe('pageKeyOf', () => {
  it('ignores the protocol and www., so one page has one key', () => {
    expect(pageKeyOf(new URL('http://www.example.com/a?x=1'))).toBe(
      pageKeyOf(new URL('https://example.com/a?x=1')),
    );
  });

  it('keeps a trailing slash as a different key, because the check decides at the final address', () => {
    expect(pageKeyOf(new URL('https://example.com/a'))).not.toBe(
      pageKeyOf(new URL('https://example.com/a/')),
    );
  });
});

describe('checkLinkAddress', () => {
  it('removes the fragment, tracking parameters, and sorts the rest', () => {
    const verdict = checkLinkAddress('/a?utm_source=mail&b=2&gclid=1&a=1#top', BASE);

    expect(verdict.kind).toBe('accepted');
    if (verdict.kind === 'accepted') {
      expect(verdict.url.href).toBe('https://example.com/a?a=1&b=2');
    }
  });

  it('gives the same key for two links to one page with different tracking parameters', () => {
    const first = checkLinkAddress('/a?fbclid=1', BASE);
    const second = checkLinkAddress('/a', BASE);

    expect(first.kind === 'accepted' && second.kind === 'accepted').toBe(true);
    if (first.kind === 'accepted' && second.kind === 'accepted') {
      expect(pageKeyOf(first.url)).toBe(pageKeyOf(second.url));
    }
  });

  it.each([
    ['javascript:alert(1)', 'unsafe-scheme'],
    ['data:text/html,<p>hi</p>', 'unsafe-scheme'],
    ['file:///etc/passwd', 'unsafe-scheme'],
    ['mailto:someone@example.com', 'unsafe-scheme'],
  ])('does not follow %s', (href, reason) => {
    const verdict = checkLinkAddress(href, BASE);

    expect(verdict.kind === 'skipped' && verdict.reason).toBe(reason);
  });

  it('does not follow a file by its extension', () => {
    const verdict = checkLinkAddress('/docs/report.PDF', BASE);

    expect(verdict.kind === 'skipped' && verdict.reason).toBe('file');
  });

  it('does not follow an action: a whole path segment, or a parameter name or value', () => {
    expect(checkLinkAddress('/account/logout', BASE)).toMatchObject({
      kind: 'skipped',
      reason: 'action',
    });
    expect(checkLinkAddress('/item?action=delete', BASE)).toMatchObject({
      kind: 'skipped',
      reason: 'action',
    });
    expect(checkLinkAddress('/cart?step=add-to-cart', BASE)).toMatchObject({
      kind: 'skipped',
      reason: 'action',
    });
  });

  it('follows an address that only contains an action word inside a segment', () => {
    expect(checkLinkAddress('/remove-me', BASE).kind).toBe('accepted');
    expect(checkLinkAddress('/logout-help', BASE).kind).toBe('accepted');
  });

  it('removes a login and password from the address it shows, and never reports them', () => {
    const verdict = checkLinkAddress('https://login:s3cret-password@example.com/private', BASE);

    expect(verdict.kind).toBe('skipped');
    if (verdict.kind === 'skipped') {
      expect(verdict.reason).toBe('credentials');
      expect(verdict.shownUrl).toBe('https://example.com/private');
      expect(JSON.stringify(verdict)).not.toContain('s3cret-password');
    }
  });

  it('does not show the password of a link that is not http or https', () => {
    const verdict = checkLinkAddress('ftp://user:s3cret-password@files.example.com/a', BASE);

    expect(verdict.kind).toBe('skipped');
    expect(JSON.stringify(verdict)).not.toContain('s3cret-password');
  });

  it('does not show an address that cannot be parsed, because it may hold a password', () => {
    const verdict = checkLinkAddress('http://user:s3cret-password@[bad', BASE);

    expect(verdict.kind).toBe('skipped');
    expect(JSON.stringify(verdict)).not.toContain('s3cret-password');
  });

  it('skips an address longer than the limit and shows only a short part of it', () => {
    const longLink = `/${'a'.repeat(MAXIMUM_URL_LENGTH)}`;

    const verdict = checkLinkAddress(longLink, BASE);

    expect(verdict.kind).toBe('skipped');
    if (verdict.kind === 'skipped') {
      expect(verdict.reason).toBe('limit');
      expect(verdict.shownUrl.length).toBeLessThanOrEqual(SHOWN_ADDRESS_LENGTH + 3);
    }
  });

  it('shows at most a short part of a 1 MB address', () => {
    const megabyteLink = `/${'b'.repeat(1_000_000)}`;

    const verdict = checkLinkAddress(megabyteLink, BASE);

    expect(verdict.kind === 'skipped' && verdict.shownUrl.length).toBeLessThanOrEqual(
      SHOWN_ADDRESS_LENGTH + 3,
    );
  });
});

describe('parseStartAddress', () => {
  it('accepts an http, https or file address', () => {
    expect(parseStartAddress('https://example.com/').href).toBe('https://example.com/');
    expect(parseStartAddress('http://localhost:8080/').hostname).toBe('localhost');
    expect(parseStartAddress('file:///tmp/site/index.html').protocol).toBe('file:');
  });

  it('throws for a text that is not an address, without repeating it', () => {
    expect(() => parseStartAddress('not an address')).toThrow('not a valid web address');
  });

  it('throws for a login and password, and does not print them', () => {
    let message = '';
    try {
      parseStartAddress('https://login:s3cret-password@example.com/');
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }

    expect(message).not.toBe('');
    expect(message).not.toContain('s3cret-password');
  });

  it('throws for a scheme other than http, https or file', () => {
    expect(() => parseStartAddress('ftp://example.com/')).toThrow('must be http, https or file');
  });
});
