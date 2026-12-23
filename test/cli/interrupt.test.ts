import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BROWSER_MARKER_PREFIX } from '../../src/browser/launch.js';

// The CLI runs from the build, because a child process cannot load the TypeScript sources with their .js imports.
// `npm run build` makes the build before the tests.
const CLI_PATH = join(dirname(fileURLToPath(import.meta.url)), '../../dist/cli/main.js');

interface ProcessRow {
  readonly processId: number;
  readonly parentId: number;
  readonly command: string;
}

function processTable(): ProcessRow[] {
  const output = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' });
  const rows: ProcessRow[] = [];
  for (const line of output.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match !== null) {
      rows.push({
        processId: Number(match[1]),
        parentId: Number(match[2]),
        command: match[3] ?? '',
      });
    }
  }
  return rows;
}

// The processes below the given one, found by walking the parent links.
function descendantsOf(rootId: number): ProcessRow[] {
  const rows = processTable();
  const found: ProcessRow[] = [];
  const parentIds = [rootId];
  for (let index = 0; index < parentIds.length; index++) {
    for (const row of rows) {
      if (row.parentId === parentIds[index]) {
        found.push(row);
        parentIds.push(row.processId);
      }
    }
  }
  return found;
}

function isAlive(processId: number): boolean {
  try {
    process.kill(processId, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(condition: () => boolean, limitMilliseconds: number): Promise<boolean> {
  const deadline = Date.now() + limitMilliseconds;
  while (!condition() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return condition();
}

describe('Ctrl+C on scan', () => {
  it('stops with code 130, says so, and leaves no browser of its own running', async () => {
    expect(existsSync(CLI_PATH), 'run "npm run build" before the tests').toBe(true);
    // A non-routable address: the browser starts, and the page never loads, so the scan is still running.
    const child: ChildProcess = spawn(
      process.execPath,
      [CLI_PATH, 'scan', 'http://10.255.255.1/'],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    );
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const exited = new Promise<number | null>((resolve) => {
      child.on('exit', (code) => resolve(code));
    });
    try {
      const hasBrowser = await waitFor(
        () =>
          descendantsOf(child.pid ?? -1).some((row) => row.command.includes(BROWSER_MARKER_PREFIX)),
        20_000,
      );
      expect(hasBrowser, 'the browser did not start in time').toBe(true);
      // Chrome starts its helper processes a moment after the main one. They are the ones that stay alive when the
      // main process is gone, so the scan is stopped only after they exist.
      await new Promise((resolve) => setTimeout(resolve, 4_000));
      const browserTree = descendantsOf(child.pid ?? -1).map((row) => row.processId);

      child.kill('SIGINT');
      // The message carries the child's stderr: a run that ended with another code shows why it failed.
      const exitCode = await exited;
      expect(exitCode, `stderr of the scan:\n${stderr}`).toBe(130);
      expect(stderr).toContain('pixel-firewall: stopped.');

      // Nothing of the browser may be left running. The check waits a few seconds, because ps lists a killed
      // process for a moment.
      const isEveryProcessGone = await waitFor(() => !browserTree.some(isAlive), 3_000);
      expect(isEveryProcessGone).toBe(true);
    } finally {
      child.kill('SIGKILL');
    }
  }, 60_000);
});
