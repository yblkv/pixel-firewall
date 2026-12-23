import { killAllBrowsers } from '../browser/launch.js';
import type { CliStreams } from './streams.js';

// The exit code of a run that was stopped with Ctrl+C. It is the shell's code for SIGINT (128 + 2).
export const EXIT_CODE_INTERRUPTED = 130;

// Runs a command that starts browsers, and stops it on Ctrl+C. Node's default for Ctrl+C ends the program at once,
// and the browsers it started would keep running. So the first Ctrl+C prints a line, closes every browser that this
// program started, and exits with EXIT_CODE_INTERRUPTED. The handler is removed when the command ends.
export async function runUntilInterrupted(
  streams: CliStreams,
  command: () => Promise<number>,
): Promise<number> {
  const onInterrupt = (): void => {
    streams.stderr.write('pixel-firewall: stopped.\n');
    void killAllBrowsers().finally(() => process.exit(EXIT_CODE_INTERRUPTED));
  };
  process.on('SIGINT', onInterrupt);
  try {
    return await command();
  } finally {
    process.off('SIGINT', onInterrupt);
  }
}
