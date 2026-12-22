import { readFileSync } from 'node:fs';
import type { Command } from 'commander';
import { CommanderError } from 'commander';
import { describe, expect, it } from 'vitest';
import { createProgram } from '../src/cli/program.js';

// Read the version straight from package.json, not from app code, so the test checks the real link.
const packageJsonText = readFileSync(new URL('../package.json', import.meta.url), 'utf-8');
const expectedVersion = (JSON.parse(packageJsonText) as { version: string }).version;

// exitOverride makes commander throw instead of exiting the test process;
// configureOutput hides its output.
function createQuietProgram(): Command {
  return createProgram()
    .exitOverride()
    .configureOutput({
      writeOut: () => undefined,
      writeErr: () => undefined,
    });
}

describe('CLI program', () => {
  it('reports the version from package.json', () => {
    expect(createProgram().version()).toBe(expectedVersion);
  });

  it('rejects an unknown option instead of silently succeeding', async () => {
    // If parsing wrongly succeeds, the error is the Command itself and the instanceof check fails.
    const error: unknown = await createQuietProgram()
      .parseAsync(['--definitely-unknown-option'], { from: 'user' })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CommanderError);
    expect((error as CommanderError).code).toBe('commander.unknownOption');
  });

  it('shows help text that contains the program name', () => {
    expect(createProgram().helpInformation()).toContain('pixel-firewall');
  });
});
