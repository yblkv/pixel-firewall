import { InvalidArgumentError } from 'commander';
import { messageOf } from '../pixels/errors.js';
import { formatScanHuman } from '../report/format-scan-human.js';
import { formatScanJson } from '../report/format-scan-json.js';
import { EXIT_CODE_ERROR, exitCodeFor } from '../report/report.js';
import type { ScanReport } from '../report/scan-report.js';
import { DEFAULT_SCAN_TIMEOUT_MILLISECONDS } from '../scan/constants.js';
import { scanPage } from '../scan/scan-page.js';
import { createXrayAnimation } from '../xray/create-xray.js';
import type { XrayFormat } from '../xray/output.js';
import { assertXrayOutputPath, writeXrayFile } from '../xray/output.js';
import { isPolicyMode } from './clean-command.js';
import type { CliStreams } from './streams.js';

// Options as commander delivers them. The mode is still a plain string here and is checked below.
export interface ScanCommandOptions {
  readonly mode: string;
  readonly json?: boolean;
  readonly xray?: string;
  // Seconds, already parsed by parseTimeoutSeconds. With --site it is the limit of each page.
  readonly timeout: number;
  readonly force?: boolean;
  // The options below work only with --site.
  readonly site?: boolean;
  readonly maxPages?: number;
  readonly ignoreRobots?: boolean;
  // Minutes, already parsed by parseSiteTimeoutMinutes.
  readonly siteTimeout?: number;
}

export const DEFAULT_TIMEOUT_SECONDS = DEFAULT_SCAN_TIMEOUT_MILLISECONDS / 1000;

// commander hands the value over as text. Zero, negative and non-numeric values are refused.
export function parseTimeoutSeconds(value: string): number {
  const seconds = Number(value);
  if (value.trim() === '' || !Number.isFinite(seconds) || seconds <= 0) {
    throw new InvalidArgumentError('Use a positive number of seconds, for example 60.');
  }
  return seconds;
}

// Returns the exit code. Never throws: every failure is printed and becomes exit code 2.
export async function runScanCommand(
  target: string,
  options: ScanCommandOptions,
  streams: CliStreams,
): Promise<number> {
  try {
    if (
      options.maxPages !== undefined ||
      options.ignoreRobots === true ||
      options.siteTimeout !== undefined
    ) {
      throw new Error(
        '--max-pages, --ignore-robots and --site-timeout work only together with --site.',
      );
    }
    const mode = options.mode;
    if (!isPolicyMode(mode)) {
      throw new Error(`Unknown mode "${mode}". Use balanced, strict or report.`);
    }
    const force = options.force === true;
    // The X-ray name is checked before the browser starts, so a wrong name costs no time.
    const xrayFormat: XrayFormat | null =
      options.xray === undefined ? null : await assertXrayOutputPath(options.xray, force);

    const result = await scanPage(target, {
      mode,
      timeoutMilliseconds: Math.round(options.timeout * 1000),
    });

    let xrayFile: string | null = null;
    if (options.xray !== undefined && xrayFormat !== null) {
      if (result.screenshot === null) {
        streams.stderr.write(
          'pixel-firewall: the page was not captured in time, so no X-ray was written.\n',
        );
      } else {
        const animation = await createXrayAnimation({
          findings: result.findings,
          screenshot: result.screenshot,
          incompleteReasons: result.incompleteReasons,
        });
        await writeXrayFile(options.xray, animation, xrayFormat, force);
        xrayFile = options.xray;
      }
    }

    const report: ScanReport = { mode, result, xrayFile };
    streams.stdout.write(options.json === true ? formatScanJson(report) : formatScanHuman(report));
    return exitCodeFor(result.findings, result.isComplete);
  } catch (error) {
    streams.stderr.write(`pixel-firewall: ${messageOf(error)}\n`);
    return EXIT_CODE_ERROR;
  }
}
