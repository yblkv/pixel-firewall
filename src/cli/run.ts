import { CommanderError } from 'commander';
import { messageOf } from '../pixels/errors.js';
import { EXIT_CODE_CLEAN, EXIT_CODE_ERROR } from '../report/report.js';
import { createProgram } from './program.js';
import type { CliStreams } from './streams.js';
import { PROCESS_STREAMS } from './streams.js';

// Runs the CLI with the given arguments (without node and the script path) and returns the exit code.
// Every error becomes exit code 2, the code for "error" in all commands, including wrong arguments.
export async function runCli(
  argumentsList: readonly string[],
  streams: CliStreams = PROCESS_STREAMS,
): Promise<number> {
  let exitCode = EXIT_CODE_CLEAN;
  const program = createProgram(streams, (code) => {
    exitCode = code;
  });
  try {
    await program.parseAsync([...argumentsList], { from: 'user' });
    return exitCode;
  } catch (error) {
    if (error instanceof CommanderError) {
      // --help and --version end normally (code 0). Other commander errors, such as an unknown option,
      // are reported by commander itself and count as exit code 2 instead of commander's own 1.
      return error.exitCode === 0 ? EXIT_CODE_CLEAN : EXIT_CODE_ERROR;
    }
    streams.stderr.write(`pixel-firewall: ${messageOf(error)}\n`);
    return EXIT_CODE_ERROR;
  }
}
