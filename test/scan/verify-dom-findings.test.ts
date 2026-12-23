import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeBrowser, launchBrowser } from '../../src/browser/launch.js';
import { decide } from '../../src/core/policy.js';
import { scanDom } from '../../src/dom/scan-dom.js';
import type { ReviewedFinding } from '../../src/pixels/types.js';
import { TimeLimit } from '../../src/scan/time-limit.js';
import { verifyBlockedDomFindings } from '../../src/scan/verify-dom-findings.js';

// These tests call the verification directly, right after a DOM scan at the top of the page. The page's
// script therefore sees its first scroll during the verification, which makes the outcome deterministic.
// (Through scanPage, a full scroll runs before the scan and the script would already have acted.)

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-verify-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

// A sentence that is not a command, so the scroll check applies to it.
const SENTENCE = 'Our lamp is rated 9.8 out of 10 by experts.';

// The sentence sits far below the first screen and is hidden with opacity 0. The script runs when the
// sentence comes on screen after the page was scrolled. The check before the verification scans the page at
// the top, so the script must not act on the page load, which can also make the sentence intersect.
function pageWith(onScreenScript: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; }
    .spacer { height: 3000px; }
    .reveal { opacity: 0; }
  </style></head><body>
    <div class="spacer">Top of the page</div>
    <p class="reveal" id="sentence">${SENTENCE}</p>
    <script>
      const sentence = document.getElementById('sentence');
      new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && window.scrollY > 0) { ${onScreenScript} }
        }
      }).observe(sentence);
    </script>
  </body></html>`;
}

// The sentence sits far below the first screen on a gradient, so its text is judged by its picture. It starts hidden
// with opacity 0, and the script shows it, in the given color, when it comes on screen.
function gradientPageWith(textColor: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; background: linear-gradient(135deg, #f4f6fb 0%, #e3e9f5 100%); }
    .spacer { height: 3000px; }
    .reveal { opacity: 0; color: ${textColor}; }
  </style></head><body>
    <div class="spacer">Top of the page</div>
    <p class="reveal" id="sentence">${SENTENCE}</p>
    <script>
      const sentence = document.getElementById('sentence');
      new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && window.scrollY > 0) { sentence.style.opacity = '1'; }
        }
      }).observe(sentence);
    </script>
  </body></html>`;
}

// Returns how many blocked copies of the sentence remain after the verification.
async function blockedAfterVerification(
  fileName: string,
  html: string,
): Promise<{
  beforeCount: number;
  afterCount: number;
}> {
  const pagePath = join(workFolder, fileName);
  await writeFile(pagePath, html, 'utf-8');
  const browser = await launchBrowser();
  const limit = new TimeLimit(60_000);
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      acceptDownloads: false,
    });
    try {
      const page = await context.newPage();
      await page.goto(`file://${pagePath}`, { waitUntil: 'load' });
      const dom = await scanDom(page);
      const reviewed: ReviewedFinding[] = dom.findings.map((finding) => ({
        finding,
        decision: decide(finding, 'balanced'),
      }));
      const result = await verifyBlockedDomFindings(context, page, reviewed, limit);
      const countBlocked = (entries: readonly ReviewedFinding[]): number =>
        entries.filter(
          (entry) => entry.decision.action === 'block' && entry.finding.text === SENTENCE,
        ).length;
      return { beforeCount: countBlocked(reviewed), afterCount: countBlocked(result.findings) };
    } finally {
      await context.close();
    }
  } finally {
    limit.stop();
    await closeBrowser(browser);
  }
}

describe('verification of blocked texts after a scroll', () => {
  it('lifts the block of a sentence that is shown only while it is on screen', async () => {
    const counts = await blockedAfterVerification(
      'shown-on-screen.html',
      pageWith("sentence.style.opacity = '1';"),
    );
    expect(counts).toEqual({ beforeCount: 1, afterCount: 0 });
  }, 120_000);

  it('keeps the block when the sentence is removed while it is on screen', async () => {
    const counts = await blockedAfterVerification(
      'removed-on-screen.html',
      pageWith('sentence.remove();'),
    );
    expect(counts).toEqual({ beforeCount: 1, afterCount: 1 });
  }, 120_000);

  it('keeps the block when the sentence is replaced by other text while it is on screen', async () => {
    const counts = await blockedAfterVerification(
      'replaced-on-screen.html',
      pageWith("sentence.textContent = 'A friendly greeting for every visitor.';"),
    );
    expect(counts).toEqual({ beforeCount: 1, afterCount: 1 });
  }, 120_000);

  it('lifts the block of an honest sentence on a gradient that is shown only while it is on screen', async () => {
    const counts = await blockedAfterVerification(
      'honest-on-gradient.html',
      gradientPageWith('#111111'),
    );
    expect(counts).toEqual({ beforeCount: 1, afterCount: 0 });
  }, 120_000);

  it('keeps the block of a pale sentence on a gradient that is shown in the same place', async () => {
    const counts = await blockedAfterVerification(
      'pale-on-gradient.html',
      gradientPageWith('#f2f2f2'),
    );
    expect(counts).toEqual({ beforeCount: 1, afterCount: 1 });
  }, 120_000);
});
