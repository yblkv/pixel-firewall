import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanPage } from '../scan/scan-page.js';
import type { ScanPageResult } from '../scan/scan-types.js';
import { DEMO_PAGE_HTML, DEMO_PHRASES } from './demo-page.js';

// Scans the built-in demo page with the real check. The page is written to a temporary folder, because
// the scan opens files and addresses; the folder is removed afterwards. Nothing is faked.
export async function scanDemoPage(): Promise<ScanPageResult> {
  const folder = await mkdtemp(join(tmpdir(), 'pixel-firewall-demo-'));
  try {
    const pagePath = join(folder, 'demo-shop.html');
    await writeFile(pagePath, DEMO_PAGE_HTML, 'utf-8');
    return await scanPage(pagePath);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// True when every planted phrase is blocked. The demo has done its job only then.
export function findsEveryDemoPhrase(result: ScanPageResult): boolean {
  return DEMO_PHRASES.every((phrase) =>
    result.findings.some(
      (entry) => entry.decision.action === 'block' && entry.finding.text.includes(phrase),
    ),
  );
}
