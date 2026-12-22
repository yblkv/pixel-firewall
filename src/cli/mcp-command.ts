import type { PolicyMode } from '../core/policy.js';
import type { ProxyStreams } from '../mcp/run-proxy.js';
import { runProxy } from '../mcp/run-proxy.js';
import { messageOf } from '../pixels/errors.js';
import { EXIT_CODE_ERROR } from '../report/report.js';
import { isPolicyMode } from './clean-command.js';

// The server that runs when no command is given after --.
const DEFAULT_SERVER_COMMAND = 'npx';
const DEFAULT_SERVER_ARGUMENTS: readonly string[] = ['-y', '@playwright/mcp@latest'];
const DEFAULT_MCP_MODE: PolicyMode = 'balanced';
// How long a page check may take before the content is treated as not checked.
const CHECK_TIMEOUT_MILLISECONDS = 30_000;

// Options as commander delivers them. The mode is still a plain string here and is checked below.
export interface McpCommandOptions {
  readonly mode?: string;
  readonly failOpen?: boolean;
  readonly log?: string;
}

// Returns the exit code. Errors are printed to stderr and become exit code 2, as in the other commands.
export async function runMcpCommand(
  serverWords: readonly string[],
  options: McpCommandOptions,
  streams: ProxyStreams,
): Promise<number> {
  try {
    const mode = options.mode ?? DEFAULT_MCP_MODE;
    if (!isPolicyMode(mode)) {
      throw new Error(`Unknown mode "${mode}". Use balanced, strict or report.`);
    }
    const [serverCommand, ...serverArguments] = serverWords;
    return await runProxy(
      {
        serverCommand: serverCommand ?? DEFAULT_SERVER_COMMAND,
        serverArguments: serverCommand === undefined ? DEFAULT_SERVER_ARGUMENTS : serverArguments,
        mode,
        failOpen: options.failOpen === true,
        logPath: options.log,
        checkTimeoutMilliseconds: CHECK_TIMEOUT_MILLISECONDS,
        workingDirectory: process.cwd(),
      },
      streams,
    );
  } catch (error) {
    streams.stderr.write(`pixel-firewall: ${messageOf(error)}\n`);
    return EXIT_CODE_ERROR;
  }
}
