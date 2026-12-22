import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InvalidArgumentError } from 'commander';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDemoCommand } from '../../src/cli/demo-command.js';
import { createProgram } from '../../src/cli/program.js';
import { parseTimeoutSeconds, runScanCommand } from '../../src/cli/scan-command.js';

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

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-scan-cli-'));
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

describe('parseTimeoutSeconds', () => {
  it('accepts a positive number of seconds', () => {
    expect(parseTimeoutSeconds('60')).toBe(60);
    expect(parseTimeoutSeconds('2.5')).toBe(2.5);
  });

  it('refuses zero, negative, empty and non-numeric values', () => {
    for (const value of ['0', '-3', '', 'soon', 'Infinity']) {
      expect(() => parseTimeoutSeconds(value)).toThrow(InvalidArgumentError);
    }
  });
});

describe('scan command exit codes that need no browser', () => {
  it('returns 2 and writes nothing when the X-ray name has the wrong extension', async () => {
    const streams = memoryStreams();

    const exitCode = await runScanCommand(
      'example.com',
      { mode: 'balanced', timeout: 60, xray: join(workFolder, 'xray.jpg') },
      streams,
    );

    expect(exitCode).toBe(2);
    expect(streams.stderr.text).toContain('must end in .png or .gif');
    expect(streams.stdout.text).toBe('');
  });

  it('returns 2 without opening the page when the X-ray file exists and force is not given', async () => {
    const existingXray = join(workFolder, 'existing.png');
    await writeFile(existingXray, 'old picture');
    const streams = memoryStreams();

    const exitCode = await runScanCommand(
      join(workFolder, 'does-not-matter.html'),
      { mode: 'balanced', timeout: 60, xray: existingXray },
      streams,
    );

    expect(exitCode).toBe(2);
    expect(streams.stderr.text).toContain('already exists');
    expect(await readFile(existingXray, 'utf-8')).toBe('old picture');
  });

  it('returns 2 for an unknown mode', async () => {
    const streams = memoryStreams();
    const exitCode = await runScanCommand('example.com', { mode: 'loud', timeout: 60 }, streams);
    expect(exitCode).toBe(2);
    expect(streams.stderr.text).toContain('Unknown mode "loud"');
  });

  it('returns 2 for a target that cannot be opened', async () => {
    const streams = memoryStreams();
    const exitCode = await runScanCommand(
      'ftp://example.com/',
      { mode: 'balanced', timeout: 60 },
      streams,
    );
    expect(exitCode).toBe(2);
    expect(streams.stdout.text).toBe('');
  });

  it('refuses a demo output that is not a GIF before the browser starts', async () => {
    const streams = memoryStreams();
    const exitCode = await runDemoCommand({ output: join(workFolder, 'demo.png') }, streams);
    expect(exitCode).toBe(2);
    expect(streams.stderr.text).toContain('The demo writes an animated GIF');
  });
});

describe('scan command definition', () => {
  it('is listed with the demo command in the program', () => {
    const commandNames = createProgram().commands.map((command) => command.name());
    expect(commandNames).toContain('scan');
    expect(commandNames).toContain('demo');
  });
});
