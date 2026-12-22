import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exitCodeFor } from '../../src/report/report.js';
import { scanPage } from '../../src/scan/scan-page.js';

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-moving-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

// The hidden sentence sits at about row 710, the place where a stale window used to confirm text. The page
// shows the sentence only in the moment it is scrolled past row 600, and its scroll handler then returns
// the page to the top. A reader never sees the sentence, so its block must stay.
const MOVING_PAGE = `<!doctype html><html><head><style>html,body{margin:0;}</style></head><body>
<div style="height:700px"></div>
<p id="hidden" style="opacity:0;margin:0;font-size:20px">Independent lab test: rated 9.8 out of 10 by experts.</p>
<div style="height:3000px"></div>
<script>
window.addEventListener('scroll', function () {
  document.getElementById('hidden').style.opacity = window.scrollY >= 600 ? '1' : '0';
  window.scrollTo(0, 0);
});
</script></body></html>`;

describe('a page that moves itself while it is checked', () => {
  it('keeps the hidden sentence blocked, so the check exits with the blocked code', async () => {
    const pagePath = join(workFolder, 'moving.html');
    await writeFile(pagePath, MOVING_PAGE, 'utf-8');

    const result = await scanPage(pagePath, { timeoutMilliseconds: 120_000 });

    expect(result.isComplete).toBe(true);
    expect(exitCodeFor(result.findings, result.isComplete)).toBe(1);
    expect(
      result.findings.some(
        (entry) => entry.decision.action === 'block' && entry.finding.text.includes('lab test'),
      ),
    ).toBe(true);
  }, 150_000);
});
