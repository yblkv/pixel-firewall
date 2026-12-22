import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanPage } from '../../src/scan/scan-page.js';

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-change-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

describe('scanPage when the page moves on by itself', () => {
  it('marks the check incomplete and reports the last address when the page navigates', async () => {
    const otherPath = join(workFolder, 'other.html');
    await writeFile(
      otherPath,
      '<!doctype html><html><body><p>Other page</p></body></html>',
      'utf-8',
    );
    const pagePath = join(workFolder, 'moves-on.html');
    await writeFile(
      pagePath,
      `<!doctype html><html><body><p>Starting page</p>
       <script>setTimeout(function () { location.href = 'other.html'; }, 100);</script>
       </body></html>`,
      'utf-8',
    );
    const result = await scanPage(pagePath);
    expect(result.incompleteReasons).toContain('page-changed');
    expect(result.isComplete).toBe(false);
    expect(result.finalUrl.endsWith('other.html')).toBe(true);
  }, 90_000);

  it('does not count a change of the fragment or a history change on the same document', async () => {
    const pagePath = join(workFolder, 'history-only.html');
    await writeFile(
      pagePath,
      `<!doctype html><html><body><p>Same document</p>
       <script>setTimeout(function () {
         history.pushState({}, '', '?next');
         location.hash = 'section';
       }, 100);</script>
       </body></html>`,
      'utf-8',
    );
    const result = await scanPage(pagePath);
    expect(result.incompleteReasons).not.toContain('page-changed');
  }, 90_000);
});
