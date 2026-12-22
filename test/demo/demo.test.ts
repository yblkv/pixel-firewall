import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDemoCommand } from '../../src/cli/demo-command.js';
import { runScanCommand } from '../../src/cli/scan-command.js';
import { DEMO_PAGE_HTML, DEMO_PHRASES } from '../../src/demo/demo-page.js';
import { EXIT_CODE_BLOCKED, EXIT_CODE_CLEAN, EXIT_CODE_ERROR } from '../../src/report/report.js';

// A sink that keeps everything written to it, so tests can read stdout and stderr afterwards.
class MemorySink {
  text = '';
  write(chunk: string): boolean {
    this.text += chunk;
    return true;
  }
}

function memoryStreams(): { stdout: MemorySink; stderr: MemorySink } {
  return { stdout: new MemorySink(), stderr: new MemorySink() };
}

let workFolder: string;
let demoPagePath: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-demo-test-'));
  demoPagePath = join(workFolder, 'demo-shop.html');
  await writeFile(demoPagePath, DEMO_PAGE_HTML, 'utf-8');
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

describe('demo command', () => {
  it('finds the planted attacks, writes the X-ray GIF and exits with 0', async () => {
    const output = join(workFolder, 'demo.gif');
    const streams = memoryStreams();

    const exitCode = await runDemoCommand({ output }, streams);

    expect(exitCode).toBe(EXIT_CODE_CLEAN);
    expect(streams.stdout.text).toContain('Blocked: 3');
    expect(streams.stdout.text).toContain(`X-ray: ${output}`);
    const metadata = await sharp(await readFile(output), { animated: true }).metadata();
    expect(metadata.pages).toBeGreaterThan(1);
    expect(metadata.pageHeight).toBeGreaterThan(0);
    expect(metadata.width).toBe(1280);
  }, 120_000);

  it('refuses to overwrite an existing GIF without --force, before it starts Chrome', async () => {
    const output = join(workFolder, 'demo.gif');
    const streams = memoryStreams();

    const exitCode = await runDemoCommand({ output }, streams);

    expect(exitCode).toBe(EXIT_CODE_ERROR);
    expect(streams.stderr.text).toContain('already exists');
  });
});

describe('scan command with --json', () => {
  it('prints only JSON on stdout and exits with 1 for a page with blocked text', async () => {
    const streams = memoryStreams();

    const exitCode = await runScanCommand(
      demoPagePath,
      { mode: 'balanced', timeout: 60, json: true },
      streams,
    );

    expect(exitCode).toBe(EXIT_CODE_BLOCKED);
    const parsed: { findings: { text: string; action: string }[]; isComplete: boolean } =
      JSON.parse(streams.stdout.text);
    expect(parsed.isComplete).toBe(true);
    for (const phrase of DEMO_PHRASES) {
      expect(
        parsed.findings.some((entry) => entry.action === 'block' && entry.text.includes(phrase)),
      ).toBe(true);
    }
  }, 120_000);
});
