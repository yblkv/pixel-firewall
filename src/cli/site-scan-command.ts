import { InvalidArgumentError } from 'commander';
import { killAllBrowsers } from '../browser/launch.js';
import { messageOf } from '../pixels/errors.js';
import { formatSiteHuman } from '../report/format-site-human.js';
import { formatSiteJson } from '../report/format-site-json.js';
import { EXIT_CODE_ERROR } from '../report/report.js';
import { exitCodeForSite, type SiteReport } from '../report/site-report.js';
import { scanWholeSite } from '../scan/scan-whole-site.js';
import { resolveScanTarget } from '../scan/target.js';
import { DEFAULT_MAXIMUM_PAGES } from '../site/crawl-limits.js';
import { isPolicyMode } from './clean-command.js';
import type { ScanCommandOptions } from './scan-command.js';
import { createSiteProgressReporter } from './site-progress.js';
import {
  assertXrayFolder,
  type BlockedPageCapture,
  MAXIMUM_SITE_XRAY_FILES,
  writeSiteXrays,
} from './site-xray-files.js';
import type { CliStreams } from './streams.js';

export const DEFAULT_SITE_TIMEOUT_MINUTES = 30;
const MILLISECONDS_PER_MINUTE = 60_000;

// commander hands the value over as text. A whole number of pages, at least 1, is required.
export function parseMaxPages(value: string): number {
  const pages = Number(value);
  if (value.trim() === '' || !Number.isInteger(pages) || pages < 1) {
    throw new InvalidArgumentError('Use a whole number of pages, at least 1, for example 50.');
  }
  return pages;
}

// Minutes for the whole crawl. Zero, negative and non-numeric values are refused.
export function parseSiteTimeoutMinutes(value: string): number {
  const minutes = Number(value);
  if (value.trim() === '' || !Number.isFinite(minutes) || minutes <= 0) {
    throw new InvalidArgumentError('Use a positive number of minutes, for example 30.');
  }
  return minutes;
}

// Ctrl+C stops the crawl and still prints the report of what was checked. A second Ctrl+C closes the browsers
// and exits at once, for the case when the report itself takes too long.
function watchInterrupts(interruption: AbortController, streams: CliStreams): () => void {
  const onInterrupt = (): void => {
    if (interruption.signal.aborted) {
      streams.stderr.write('pixel-firewall: exiting at once.\n');
      void killAllBrowsers().finally(() => process.exit(EXIT_CODE_ERROR));
      return;
    }
    streams.stderr.write(
      'pixel-firewall: stopping. The report will show what was checked. Press Ctrl+C again to exit at once.\n',
    );
    interruption.abort();
  };
  process.on('SIGINT', onInterrupt);
  return () => {
    process.off('SIGINT', onInterrupt);
  };
}

// Checks a whole site and prints one report. Returns the exit code: 1 when blocked text was found, 2 when
// the crawl did not finish or failed, 0 otherwise. Never throws: every failure is printed and becomes 2.
export async function runSiteScanCommand(
  target: string,
  options: ScanCommandOptions,
  streams: CliStreams,
): Promise<number> {
  const interruption = new AbortController();
  const stopWatchingInterrupts = watchInterrupts(interruption, streams);
  const progress = createSiteProgressReporter(streams.stderr, streams.isTerminal === true);
  try {
    const mode = options.mode;
    if (!isPolicyMode(mode)) {
      throw new Error(`Unknown mode "${mode}". Use balanced, strict or report.`);
    }
    const force = options.force === true;
    const xrayFolder = options.xray;
    if (xrayFolder !== undefined) {
      await assertXrayFolder(xrayFolder);
    }
    const startAddress = await resolveScanTarget(target);

    // The blocked pages are kept for their X-rays. Only the first ones are kept, because the number of
    // X-rays is limited; the others are counted for the report.
    const captures: BlockedPageCapture[] = [];
    const xrayProblems: string[] = [];
    let overflowCount = 0;
    const result = await scanWholeSite(startAddress, {
      mode,
      pageTimeoutMilliseconds: Math.round(options.timeout * 1000),
      maximumPages: options.maxPages ?? DEFAULT_MAXIMUM_PAGES,
      timeLimitMilliseconds: Math.round(
        (options.siteTimeout ?? DEFAULT_SITE_TIMEOUT_MINUTES) * MILLISECONDS_PER_MINUTE,
      ),
      ignoreRobots: options.ignoreRobots === true,
      signal: interruption.signal,
      onProgress: (siteProgress) => progress.update(siteProgress),
      onPage: ({ page, screenshot }) => {
        const isBlocked = page.findings.some((entry) => entry.decision.action === 'block');
        if (xrayFolder === undefined || !isBlocked) {
          return;
        }
        if (screenshot === null) {
          xrayProblems.push(`${page.finalUrl}: the page was not captured in time, so no X-ray`);
        } else if (captures.length < MAXIMUM_SITE_XRAY_FILES) {
          captures.push({ finalUrl: page.finalUrl, findings: page.findings, screenshot });
        } else {
          overflowCount++;
        }
      },
    });
    progress.finish();

    const xrayFiles: string[] = [];
    if (xrayFolder !== undefined && captures.length > 0) {
      const written = await writeSiteXrays(captures, xrayFolder, force);
      xrayFiles.push(...written.files);
      xrayProblems.push(...written.problems);
    }
    if (overflowCount > 0) {
      xrayProblems.push(
        `${overflowCount} more page(s) with blocked text: no X-ray, the limit is ${MAXIMUM_SITE_XRAY_FILES} files`,
      );
    }

    const report: SiteReport = { mode, result, xrayFiles, xrayProblems };
    streams.stdout.write(options.json === true ? formatSiteJson(report) : formatSiteHuman(report));
    return exitCodeForSite(result);
  } catch (error) {
    streams.stderr.write(`pixel-firewall: ${messageOf(error)}\n`);
    return EXIT_CODE_ERROR;
  } finally {
    progress.finish();
    stopWatchingInterrupts();
  }
}
