import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeLinks } from '../../src/scan/read-links.js';
import { scanPage } from '../../src/scan/scan-page.js';

describe('normalizeLinks', () => {
  it('keeps web addresses only, without fragments, each once, in page order', () => {
    const links = normalizeLinks([
      'https://example.com/a#top',
      'https://example.com/a',
      'mailto:someone@example.com',
      'javascript:void(0)',
      'file:///private/page.html',
      'http://example.org/',
      'https://example.com/b?x=1#frag',
    ]);
    expect(links).toEqual([
      'https://example.com/a',
      'http://example.org/',
      'https://example.com/b?x=1',
    ]);
  });

  it('drops an address that does not parse', () => {
    expect(normalizeLinks(['http://[broken', 'https://example.com/'])).toEqual([
      'https://example.com/',
    ]);
  });
});

describe('scanPage links', () => {
  let workFolder: string;

  beforeAll(async () => {
    workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-links-'));
  });

  afterAll(async () => {
    await rm(workFolder, { recursive: true, force: true });
  });

  it('returns the web links of the page, and no relative file link', async () => {
    const pagePath = join(workFolder, 'links.html');
    await writeFile(
      pagePath,
      `<!doctype html><html><body>
        <a href="https://example.com/page#top">top</a>
        <a href="https://example.com/page">again</a>
        <a href="mailto:someone@example.com">mail</a>
        <a href="other.html">relative file</a>
        <a href="javascript:void(0)">script</a>
      </body></html>`,
      'utf-8',
    );
    const result = await scanPage(pagePath);
    expect(result.links).toEqual(['https://example.com/page']);
  }, 60_000);
});
