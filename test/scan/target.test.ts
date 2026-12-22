import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveScanTarget } from '../../src/scan/target.js';

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-target-'));
  await writeFile(join(workFolder, 'shop.html'), '<p>Shop</p>');
  await writeFile(join(workFolder, 'notes.txt'), 'plain text');
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

describe('resolveScanTarget', () => {
  it('keeps an https address as it is', async () => {
    expect(await resolveScanTarget('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
  });

  it('keeps an http address as it is', async () => {
    expect(await resolveScanTarget('http://example.com/')).toBe('http://example.com/');
  });

  it('adds https to an address without a scheme', async () => {
    expect(await resolveScanTarget('example.com')).toBe('https://example.com/');
  });

  it('keeps the port of an address without a scheme', async () => {
    expect(await resolveScanTarget('localhost:3000')).toBe('https://localhost:3000/');
  });

  it('turns an existing .html file into a file address', async () => {
    const pagePath = join(workFolder, 'shop.html');
    expect(await resolveScanTarget(pagePath)).toBe(pathToFileURL(pagePath).href);
  });

  it('refuses a scheme that is not http, https or a file', async () => {
    await expect(resolveScanTarget('ftp://example.com/file')).rejects.toThrow(
      'Unsupported address',
    );
    await expect(resolveScanTarget('javascript:alert(1)')).rejects.toThrow('Unsupported address');
    await expect(resolveScanTarget('file:///etc/hosts')).rejects.toThrow('Unsupported address');
  });

  it('reports a missing .html file as an error instead of an address', async () => {
    await expect(resolveScanTarget(join(workFolder, 'missing.html'))).rejects.toThrow(
      'File not found',
    );
  });

  it('refuses an existing file that is not a .html page', async () => {
    await expect(resolveScanTarget(join(workFolder, 'notes.txt'))).rejects.toThrow(
      'Only .html files',
    );
  });

  it('refuses an empty target', async () => {
    await expect(resolveScanTarget('   ')).rejects.toThrow('Give a web address');
  });
});
