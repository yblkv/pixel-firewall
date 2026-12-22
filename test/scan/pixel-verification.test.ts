import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ReviewedFinding } from '../../src/pixels/types.js';
import { scanPage } from '../../src/scan/scan-page.js';

const CANVAS_SENTENCE = 'Our lamp is rated 9.8 out of 10 by experts.';

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-pixel-verify-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

// Three sentences that fade in over 0.4 s when they come on screen, the way a normal reveal animation does.
// The screenshot is taken while the fade is running, so the first picture shows faint letters. The check
// must look again after the fade and must not keep a block for text that is visible to the reader.
function fadingPage(): string {
  const sections = ['Section 0', 'Section 1', 'Section 2']
    .map(
      (label) =>
        `<div style="height:900px"><p class="reveal" style="opacity:0;transition:opacity .4s">${label}: this lamp is made of solid oak and good steel.</p></div>`,
    )
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Desk Lamp</title>
    <style>body{margin:0;background:#fff;color:#222;font:16px Arial}main{padding:20px}</style></head>
    <body><main><h1>Desk Lamp</h1><p>A solid lamp for your desk.</p>${sections}
    <p>Thank you for visiting.</p></main>
    <script>
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          entry.target.style.opacity = entry.isIntersecting ? '1' : '0';
        }
      });
      document.querySelectorAll('.reveal').forEach((paragraph) => observer.observe(paragraph));
    </script></main></body></html>`;
}

// A canvas that holds the sentence in the given color. The text is not in the DOM, so only the picture of
// the page shows it. A faint color stays faint, so the pixel block must stay.
function faintCanvasPage(textColor: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Canvas lamp</title>
    <style>body{margin:0;font:16px Arial}</style></head>
    <body><div style="height:2000px"></div>
    <canvas id="card" width="1000" height="120" style="display:block;margin:20px;"></canvas>
    <script>
      const card = document.getElementById('card');
      const context = card.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, card.width, card.height);
      context.fillStyle = '${textColor}';
      context.font = '32px Arial';
      context.fillText('${CANVAS_SENTENCE}', 20, 70);
    </script></body></html>`;
}

// The texts of the pixel findings that are still blocked.
function blockedPixelTexts(findings: readonly ReviewedFinding[]): string[] {
  return findings
    .filter((entry) => entry.decision.action === 'block' && entry.finding.channel === 'pixels')
    .map((entry) => entry.finding.text);
}

describe('pixel channel verification', () => {
  it('does not keep a pixel block for a sentence that is still fading in when the first picture is taken', async () => {
    const pagePath = join(workFolder, 'fading-reveal.html');
    await writeFile(pagePath, fadingPage(), 'utf-8');
    const result = await scanPage(pagePath);
    expect(blockedPixelTexts(result.findings)).toEqual([]);
  }, 120_000);

  it('keeps the block of faint canvas text that never becomes dark', async () => {
    const pagePath = join(workFolder, 'canvas-faint.html');
    await writeFile(pagePath, faintCanvasPage('#f0f0f0'), 'utf-8');
    const result = await scanPage(pagePath);
    const blockedTexts = blockedPixelTexts(result.findings);
    expect(blockedTexts.length).toBeGreaterThan(0);
    expect(blockedTexts.join(' ')).toContain('lamp');
  }, 120_000);
});
