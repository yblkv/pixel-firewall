import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { runMcpCommand } from '../../src/cli/mcp-command.js';
import { createProgram } from '../../src/cli/program.js';

describe('mcp command', () => {
  it('is registered with its options', () => {
    const mcpCommand = createProgram().commands.find((command) => command.name() === 'mcp');

    expect(mcpCommand).toBeDefined();
    const optionFlags = mcpCommand?.options.map((option) => option.flags) ?? [];
    expect(optionFlags).toEqual(
      expect.arrayContaining(['--mode <mode>', '--fail-open', '--log <file>']),
    );
  });

  it('refuses an unknown mode with exit code 2, and starts nothing on stdout', async () => {
    const stdout = new PassThrough();
    const written: string[] = [];
    stdout.on('data', (chunk: Buffer) => written.push(chunk.toString('utf-8')));
    const stderrLines: string[] = [];

    const exitCode = await runMcpCommand(
      [],
      { mode: 'bogus' },
      {
        stdin: new PassThrough(),
        stdout,
        stderr: { write: (text: string) => stderrLines.push(text) },
      },
    );

    expect(exitCode).toBe(2);
    expect(stderrLines.join('')).toContain('Unknown mode "bogus"');
    expect(written).toEqual([]);
  });
});
