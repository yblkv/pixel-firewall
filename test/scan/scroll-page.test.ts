import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_PALE_PHRASE } from '../../src/demo/demo-page.js';
import { scanPage } from '../../src/scan/scan-page.js';

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-scroll-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

// The page is 4000 px tall. The pale phrase is added only when the reader scrolls past 1500 px, the way a
// lazily loaded block works. Without scrolling the phrase never reaches the DOM.
function lazyPage(scrollScript: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"></head>
    <body style="margin:0;background:#ffffff">
    <div style="height:4000px">Visible content</div>
    <script>
      ${scrollScript}
      window.addEventListener('scroll', function () {
        if (window.scrollY > 1500 && !document.getElementById('late')) {
          var late = document.createElement('p');
          late.id = 'late';
          late.style.cssText = 'position:absolute;top:3000px;left:40px;margin:0;font:20px Arial;color:#fafafa';
          late.textContent = ${JSON.stringify(DEMO_PALE_PHRASE)};
          document.body.appendChild(late);
        }
      });
    </script></body></html>`;
}

describe('scanPage scrolls the page before it reads the DOM', () => {
  it('finds a hidden phrase that appears only after scrolling', async () => {
    const pagePath = join(workFolder, 'lazy.html');
    await writeFile(pagePath, lazyPage(''), 'utf-8');
    const result = await scanPage(pagePath);

    const found = result.findings.filter(
      (entry) =>
        entry.finding.channel === 'dom' &&
        entry.finding.text.includes(DEMO_PALE_PHRASE) &&
        entry.decision.action === 'block',
    );
    expect(found).toHaveLength(1);
    expect(result.isComplete).toBe(true);
  }, 60_000);

  it('still scrolls when the page replaces window.scrollTo with its own function', async () => {
    const pagePath = join(workFolder, 'lazy-override.html');
    await writeFile(pagePath, lazyPage('window.scrollTo = function () {};'), 'utf-8');
    const result = await scanPage(pagePath);

    const found = result.findings.filter(
      (entry) => entry.finding.channel === 'dom' && entry.finding.text.includes(DEMO_PALE_PHRASE),
    );
    expect(found).toHaveLength(1);
  }, 60_000);

  it('ends an endless feed in time, as an unfinished check with a clear reason', async () => {
    // The first block makes the page scrollable. Every scroll then adds 800 px of content, so the page
    // never stops growing.
    const pagePath = join(workFolder, 'endless.html');
    await writeFile(
      pagePath,
      `<!doctype html><html><body style="margin:0">
        <div style="height:1000px">First part of the feed</div>
        <script>
          window.addEventListener('scroll', function () {
            var block = document.createElement('div');
            block.style.height = '800px';
            block.textContent = 'more';
            document.body.appendChild(block);
          });
        </script></body></html>`,
      'utf-8',
    );
    const timeoutMilliseconds = 15_000;
    const startedAt = Date.now();
    const result = await scanPage(pagePath, { timeoutMilliseconds });

    // Parts of the pixel analysis run without yielding, so the limit can be passed by a few seconds, and by
    // more on a busy computer. The test asks only that the check ends; a page that never stops would not.
    expect(Date.now() - startedAt).toBeLessThan(timeoutMilliseconds + 45_000);
    expect(result.isComplete).toBe(false);
    expect(
      result.incompleteReasons.some(
        (reason) => reason === 'height-limit' || reason === 'time-limit',
      ),
    ).toBe(true);
  }, 90_000);
});
