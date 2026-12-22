import { Command, Option } from 'commander';
import { POLICY_MODES } from '../core/policy.js';
import { DEFAULT_SCREENSHOT_MODE } from '../pixels/types.js';
import { getPackageVersion } from '../version.js';
import type { CleanCommandOptions } from './clean-command.js';
import { runCleanCommand } from './clean-command.js';
import type { CliStreams } from './streams.js';
import { PROCESS_STREAMS } from './streams.js';

// Built without parsing argv, so tests can inspect the program without starting a process.
// onExitCode receives the exit code of the clean command; runCli uses it to return the code.
export function createProgram(
  streams: CliStreams = PROCESS_STREAMS,
  onExitCode: (exitCode: number) => void = () => undefined,
): Command {
  // exitOverride makes commander throw instead of exiting the process; runCli turns the error into an
  // exit code. Subcommands created with command() inherit these settings.
  const program = new Command()
    .name('pixel-firewall')
    .description(
      'X-ray for web pages and screenshots: reveals text that humans cannot see but AI agents read.',
    )
    .version(getPackageVersion())
    .exitOverride()
    .configureOutput({
      writeOut: (text) => streams.stdout.write(text),
      writeErr: (text) => streams.stderr.write(text),
    });

  program
    .command('clean')
    .description('find hidden text in a screenshot and paint it over')
    .argument('<image>', 'PNG, JPEG or WebP file')
    .option(
      '-o, --output <file>',
      'where to write the cleaned image (default: <name>.clean.<ext> next to the image)',
    )
    .addOption(
      new Option(
        '--mode <mode>',
        'balanced paints the found areas, strict paints every faint pixel, report changes nothing',
      )
        .choices(POLICY_MODES)
        .default(DEFAULT_SCREENSHOT_MODE),
    )
    .option('--json', 'print the result as JSON on stdout; other messages go to stderr')
    .option('--force', 'overwrite the output file if it already exists')
    .action(async (imagePath: string, options: CleanCommandOptions) => {
      onExitCode(await runCleanCommand(imagePath, options, streams));
    });

  return program;
}
