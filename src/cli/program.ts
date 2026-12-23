import { Command, Option } from 'commander';
import { POLICY_MODES } from '../core/policy.js';
import { DEFAULT_SCREENSHOT_MODE } from '../pixels/types.js';
import { getPackageVersion } from '../version.js';
import type { CleanCommandOptions } from './clean-command.js';
import { runCleanCommand } from './clean-command.js';
import type { DemoCommandOptions } from './demo-command.js';
import { DEFAULT_DEMO_OUTPUT, runDemoCommand } from './demo-command.js';
import { runUntilInterrupted } from './interrupt.js';
import type { McpCommandOptions } from './mcp-command.js';
import { runMcpCommand } from './mcp-command.js';
import type { ScanCommandOptions } from './scan-command.js';
import { DEFAULT_TIMEOUT_SECONDS, parseTimeoutSeconds, runScanCommand } from './scan-command.js';
import { parseMaxPages, parseSiteTimeoutMinutes, runSiteScanCommand } from './site-scan-command.js';
import type { CliStreams } from './streams.js';
import { PROCESS_STREAMS } from './streams.js';

// Built without parsing argv, so tests can inspect the program without starting a process.
// onExitCode receives the exit code of the command that ran; runCli uses it to return the code.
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

  program
    .command('scan')
    .description(
      'check a web page or a local .html file for text that humans cannot see but AI reads',
    )
    .argument('<target>', 'web address (http or https) or a path to a .html file')
    .addOption(
      new Option(
        '--mode <mode>',
        'balanced blocks commands and hidden sentences, strict blocks every hidden text, report blocks nothing',
      )
        .choices(POLICY_MODES)
        .default(DEFAULT_SCREENSHOT_MODE),
    )
    .option('--json', 'print the result as JSON on stdout; it lists every finding')
    .option(
      '--xray <file>',
      'write the X-ray of the page as a .png (last frame) or .gif (animation)',
    )
    .option(
      '--timeout <seconds>',
      'stop the check after this many seconds; an unfinished check is reported as incomplete',
      parseTimeoutSeconds,
      DEFAULT_TIMEOUT_SECONDS,
    )
    .option('--force', 'overwrite the X-ray file if it already exists')
    .option(
      '--site',
      'check every page of the site the address belongs to; --timeout then applies to each page, and --xray takes a folder',
    )
    .option('--max-pages <count>', 'with --site: how many pages to check at most', parseMaxPages)
    .option(
      '--ignore-robots',
      'with --site: do not read robots.txt; use it only for a site you own',
    )
    .option(
      '--site-timeout <minutes>',
      'with --site: stop the whole crawl after this many minutes (default 30)',
      parseSiteTimeoutMinutes,
    )
    .action(async (target: string, options: ScanCommandOptions) => {
      onExitCode(
        options.site === true
          ? await runSiteScanCommand(target, options, streams)
          : await runUntilInterrupted(streams, () => runScanCommand(target, options, streams)),
      );
    });

  program
    .command('demo')
    .description('scan the built-in demo shop page and write its X-ray as an animated GIF')
    .option('-o, --output <file>', 'GIF file to write', DEFAULT_DEMO_OUTPUT)
    .option('--force', 'overwrite the output file if it already exists')
    .action(async (options: DemoCommandOptions) => {
      onExitCode(await runUntilInterrupted(streams, () => runDemoCommand(options, streams)));
    });

  program
    .command('mcp')
    .description(
      'run an MCP server through pixel-firewall: page content is checked before the agent gets it',
    )
    .argument(
      '[server...]',
      'the MCP server command after --; default: npx -y @playwright/mcp@latest',
    )
    .addOption(
      new Option(
        '--mode <mode>',
        'balanced removes found hidden text, strict also removes faint pixels, report changes nothing',
      ).choices(POLICY_MODES),
    )
    .option('--fail-open', 'show page content that could not be checked, marked as not checked')
    .option('--log <file>', 'write the found hidden text as JSON Lines (file rights 0600)')
    .action(async (serverWords: string[], options: McpCommandOptions) => {
      // The protocol needs the real stdin and stdout, so this command does not use the injected streams.
      onExitCode(
        await runMcpCommand(serverWords, options, {
          stdin: process.stdin,
          stdout: process.stdout,
          stderr: streams.stderr,
        }),
      );
    });

  return program;
}
