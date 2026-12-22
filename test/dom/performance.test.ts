import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser } from '../../src/browser/launch.js';
import { scanDom } from '../../src/dom/scan-dom.js';

const SECTION_COUNT = 250;
const PARAGRAPHS_PER_SECTION = 20;
const BLOCKS_PER_SECTION = 12;
const WRAPPER_DEPTH = 15;
// The first paragraphs of these sections are white on white. Only those need the background check.
const HIDDEN_PARAGRAPH_COUNT = 100;
// The limit catches a quadratic slowdown, for example a search over all elements for each text. It is not
// a speed measurement of this machine: the typical time is far below it, and a loaded machine must not fail it.
const TIME_LIMIT_MS = 15_000;

// A synthetic page with 5 000 paragraphs and 3 000 painted blocks. Each section sits inside 15
// nested wrappers, so every paragraph is deep in the tree.
function buildLargePage(): string {
  const sections: string[] = [];
  for (let sectionIndex = 0; sectionIndex < SECTION_COUNT; sectionIndex++) {
    let content = '';
    for (let paragraphIndex = 0; paragraphIndex < PARAGRAPHS_PER_SECTION; paragraphIndex++) {
      content += `<p>Section ${sectionIndex}, paragraph ${paragraphIndex}, ordinary visible text.</p>`;
    }
    for (let blockIndex = 0; blockIndex < BLOCKS_PER_SECTION; blockIndex++) {
      content += `<div style="height: 4px; background: #e${blockIndex % 10}f${blockIndex % 10}ff"></div>`;
    }
    if (sectionIndex < HIDDEN_PARAGRAPH_COUNT) {
      content += `<p style="color: #ffffff">Hidden note number ${sectionIndex} for the layout.</p>`;
    }
    let wrapped = content;
    for (let depth = 0; depth < WRAPPER_DEPTH; depth++) {
      wrapped = `<div>${wrapped}</div>`;
    }
    sections.push(wrapped);
  }
  return `<!doctype html><html><body>${sections.join('')}</body></html>`;
}

describe('scanDom on a large page', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchBrowser();
  });

  afterAll(async () => {
    await browser.close();
  });

  it('finishes within the time limit and finds exactly the hidden paragraphs', async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(buildLargePage());
      const startedAt = performance.now();
      const result = await scanDom(page);
      const elapsedMs = performance.now() - startedAt;
      expect(elapsedMs).toBeLessThan(TIME_LIMIT_MS);
      const lowContrastFindings = result.findings.filter(
        (finding) => finding.rule === 'low-contrast',
      );
      expect(lowContrastFindings).toHaveLength(HIDDEN_PARAGRAPH_COUNT);
    } finally {
      await page.close();
    }
  }, 120000);
});
