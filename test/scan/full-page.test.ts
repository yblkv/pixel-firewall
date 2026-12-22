import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanPage } from '../../src/scan/scan-page.js';

let workFolder: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-capture-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

// Blocks of 75 px, alternately black and white, from the top of the page. The edges fall on rows that are
// multiples of 75, which are not the rows where the windows of the capture start or end. A capture that
// joins its pieces at the wrong row shows up as a wrong colour at an edge.
const BLOCK_HEIGHT = 75;
const PAGE_HEIGHT = 3000;

function blockPage(extraStyle: string): string {
  const blocks = Array.from({ length: PAGE_HEIGHT / BLOCK_HEIGHT }, (_, index) => {
    const colour = index % 2 === 0 ? '#000000' : '#ffffff';
    return `<div style="height:${BLOCK_HEIGHT}px;background:${colour}"></div>`;
  }).join('');
  return `<!doctype html><html><head><style>html,body{margin:0;} ${extraStyle}</style></head>
    <body>${blocks}</body></html>`;
}

// Checks that every row of the picture has the colour its block has in the page.
async function expectBlocksInOrder(screenshot: Buffer, pageHeight: number): Promise<void> {
  const { data, info } = await sharp(screenshot).raw().toBuffer({ resolveWithObject: true });
  expect(info.width).toBe(1280);
  expect(info.height).toBe(pageHeight);
  const column = 100;
  for (let row = 0; row < pageHeight; row++) {
    const isBlackBlock = Math.floor(row / BLOCK_HEIGHT) % 2 === 0;
    const value = data[(row * info.width + column) * info.channels];
    if (value === undefined || value !== (isBlackBlock ? 0 : 255)) {
      throw new Error(`Row ${row} has the wrong colour: ${value}`);
    }
  }
}

describe('the full-page screenshot', () => {
  it('joins the window pictures of a scrollable page without shifting any row', async () => {
    const pagePath = join(workFolder, 'blocks.html');
    await writeFile(pagePath, blockPage(''), 'utf-8');
    const result = await scanPage(pagePath);
    expect(result.screenshot).not.toBeNull();
    await expectBlocksInOrder(result.screenshot ?? Buffer.alloc(0), PAGE_HEIGHT);
  }, 90_000);

  it('still covers the whole page when the page does not scroll', async () => {
    // The page's own script pulls it back to the top on every scroll, so the window pictures show the top
    // again. The rows that the scroll cannot reach are then taken the slow way.
    const pagePath = join(workFolder, 'locked-scroll.html');
    await writeFile(
      pagePath,
      blockPage('').replace(
        '</body>',
        "<script>window.addEventListener('scroll', function () { window.scrollTo(0, 0); });</script></body>",
      ),
      'utf-8',
    );
    const result = await scanPage(pagePath);
    expect(result.screenshot).not.toBeNull();
    await expectBlocksInOrder(result.screenshot ?? Buffer.alloc(0), PAGE_HEIGHT);
  }, 120_000);
});
