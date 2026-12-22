import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/run.js';

// These tests go through runCli, the real argument parser, so a wrong default value or an option that is
// always passed (which broke plain scans once) shows up here. The command functions are not called directly.

// A sink that keeps everything written to it.
class MemorySink {
  text = '';
  write(chunk: string): boolean {
    this.text += chunk;
    return true;
  }
}

let workFolder: string;
let plainPagePath: string;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-parse-'));
  plainPagePath = join(workFolder, 'plain.html');
  await writeFile(
    plainPagePath,
    '<!doctype html><html><body><p>Plain page</p></body></html>',
    'utf-8',
  );
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

function memoryStreams(): { stdout: MemorySink; stderr: MemorySink } {
  return { stdout: new MemorySink(), stderr: new MemorySink() };
}

describe('CLI argument parsing, end to end', () => {
  it('a plain scan without site options runs and exits 0', async () => {
    const streams = memoryStreams();
    const exitCode = await runCli(['scan', plainPagePath], streams);
    expect(exitCode).toBe(0);
    expect(streams.stdout.text).toContain('No blocked hidden text found.');
  }, 120_000);

  it('a site option without --site is refused with exit code 2', async () => {
    const streams = memoryStreams();
    const exitCode = await runCli(['scan', plainPagePath, '--max-pages', '3'], streams);
    expect(exitCode).toBe(2);
    expect(streams.stderr.text).toContain('work only together with --site');
  });

  it('--site-timeout alone, without --site, is refused too', async () => {
    const streams = memoryStreams();
    const exitCode = await runCli(['scan', plainPagePath, '--site-timeout', '5'], streams);
    expect(exitCode).toBe(2);
    expect(streams.stderr.text).toContain('work only together with --site');
  });

  it('scan --site checks the site and prints the site report', async () => {
    const streams = memoryStreams();
    const exitCode = await runCli(['scan', plainPagePath, '--site', '--max-pages', '1'], streams);
    expect(exitCode).toBe(0);
    expect(streams.stdout.text).toContain('Site:');
    expect(streams.stdout.text).toContain(
      'Result: no blocked hidden text, and the check finished.',
    );
  }, 120_000);

  it('scan --site rejects a page limit of zero with exit code 2', async () => {
    const streams = memoryStreams();
    const exitCode = await runCli(['scan', plainPagePath, '--site', '--max-pages', '0'], streams);
    expect(exitCode).toBe(2);
    expect(streams.stderr.text).toContain('whole number of pages');
  });

  it('clean still parses its own options and writes its output file', async () => {
    const imagePath = join(workFolder, 'blank.png');
    const outputPath = join(workFolder, 'blank-cleaned.png');
    await sharp({
      create: { width: 40, height: 40, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .png()
      .toFile(imagePath);
    const streams = memoryStreams();
    const exitCode = await runCli(
      ['clean', imagePath, '--mode', 'balanced', '-o', outputPath],
      streams,
    );
    expect(exitCode).toBe(0);
    await access(outputPath);
  });

  it('demo parses its output option and writes the GIF', async () => {
    const outputPath = join(workFolder, 'demo.gif');
    const streams = memoryStreams();
    const exitCode = await runCli(['demo', '-o', outputPath], streams);
    expect(exitCode).toBe(0);
    const gifStart = await readFile(outputPath);
    expect(gifStart.subarray(0, 3).toString('ascii')).toBe('GIF');
  }, 180_000);
});
