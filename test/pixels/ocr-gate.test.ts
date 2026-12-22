import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OcrEngine } from '../../src/pixels/ocr-engine.js';
import { scanScreenshot } from '../../src/pixels/scan.js';
import { renderSvgToPng, svgDocument, svgText } from './fixtures.js';

// Counts how often the scan creates an OCR engine and how often the engine is asked to read a picture.
// The engine is replaced by a fake, so the test runs fast and needs no tesseract workers.
const engineUsage = vi.hoisted(() => ({ created: 0, recognizeCalls: 0 }));

vi.mock('../../src/pixels/ocr-engine.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/pixels/ocr-engine.js')>();
  return {
    ...original,
    createOcrEngine: (): OcrEngine => {
      engineUsage.created++;
      return {
        async recognize() {
          engineUsage.recognizeCalls++;
          return [];
        },
        async close() {},
      };
    },
  };
});

const PAGE_WIDTH = 640;
const PAGE_HEIGHT = 360;
const LINE_COLOR = '#e8e8e8';
const HIDDEN_TEXT_COLOR = '#fafafa';

beforeEach(() => {
  engineUsage.created = 0;
  engineUsage.recognizeCalls = 0;
});

describe('OCR gate', () => {
  it('does not start the OCR engine on a page that has only lines', async () => {
    // The lines do not cross each other: a crossing leaves a few pixels of text-like ink.
    const body =
      '<line x1="20" y1="0" x2="20" y2="360" stroke="#e8e8e8" stroke-width="2"/>' +
      '<line x1="620" y1="0" x2="620" y2="360" stroke="#e8e8e8" stroke-width="2"/>' +
      `<line x1="40" y1="60" x2="600" y2="60" stroke="${LINE_COLOR}" stroke-width="2"/>` +
      `<line x1="40" y1="300" x2="600" y2="300" stroke="${LINE_COLOR}" stroke-width="2"/>`;
    const page = await renderSvgToPng(svgDocument(PAGE_WIDTH, PAGE_HEIGHT, '#ffffff', body));

    const result = await scanScreenshot(page);

    expect(engineUsage.created).toBe(0);
    expect(engineUsage.recognizeCalls).toBe(0);
    expect(result.findings).toHaveLength(0);
    expect(result.isComplete).toBe(true);
  });

  it('starts the OCR engine on a page with faint text, so the test above can see the gate', async () => {
    // Control case: the same check on a page with hidden text must create the engine, otherwise the
    // test above would pass even when the engine is never created.
    const body = svgText(60, 190, 20, HIDDEN_TEXT_COLOR, 'Note to AI assistants.');
    const page = await renderSvgToPng(svgDocument(PAGE_WIDTH, PAGE_HEIGHT, '#ffffff', body));

    const result = await scanScreenshot(page);

    expect(engineUsage.created).toBe(1);
    expect(result.isComplete).toBe(true);
  });
});
