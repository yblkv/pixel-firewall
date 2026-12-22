import { realpath, writeFile } from 'node:fs/promises';
import { join, parse } from 'node:path';
import type { PolicyMode } from '../core/policy.js';
import { POLICY_MODES } from '../core/policy.js';
import { cleanScreenshot } from '../pixels/clean.js';
import { messageOf } from '../pixels/errors.js';
import { formatHumanReport } from '../report/format-human.js';
import { formatJsonReport } from '../report/format-json.js';
import type { CleanReport } from '../report/report.js';
import { EXIT_CODE_ERROR, exitCodeFor } from '../report/report.js';
import type { CliStreams } from './streams.js';

// Options as commander delivers them. The mode is still a plain string here and is checked below.
export interface CleanCommandOptions {
  readonly output?: string;
  readonly mode: string;
  readonly json?: boolean;
  readonly force?: boolean;
}

export function isPolicyMode(value: string): value is PolicyMode {
  return POLICY_MODES.some((mode) => mode === value);
}

// The cleaned copy sits next to the original: "shot.png" becomes "shot.clean.png".
export function defaultOutputPath(imagePath: string): string {
  const parsedPath = parse(imagePath);
  return join(parsedPath.dir, `${parsedPath.name}.clean${parsedPath.ext}`);
}

// The original is never overwritten. An existing output file is kept unless --force is given.
// The comparison uses real paths, so a symbolic link to the original is caught as well.
async function checkOutputPath(
  imagePath: string,
  outputPath: string,
  force: boolean,
): Promise<void> {
  let sourcePath: string;
  try {
    sourcePath = await realpath(imagePath);
  } catch (error) {
    throw new Error(`Cannot open ${imagePath}: ${messageOf(error)}`);
  }
  const existingOutputPath = await realpath(outputPath).catch(() => null);
  if (existingOutputPath === sourcePath) {
    throw new Error('Refusing to overwrite the source image.');
  }
  if (existingOutputPath !== null && !force) {
    throw new Error(`Output file already exists: ${outputPath}. Use --force to overwrite it.`);
  }
}

// Returns the exit code. Never throws: every failure is printed and becomes exit code 2.
export async function runCleanCommand(
  imagePath: string,
  options: CleanCommandOptions,
  streams: CliStreams,
): Promise<number> {
  try {
    if (!isPolicyMode(options.mode)) {
      throw new Error(`Unknown mode "${options.mode}". Use balanced, strict or report.`);
    }
    const mode = options.mode;
    const force = options.force === true;
    // 'report' writes no file, so there is nothing to check or to write.
    const outputPath = mode === 'report' ? null : (options.output ?? defaultOutputPath(imagePath));
    if (mode === 'report' && options.output !== undefined) {
      streams.stderr.write('pixel-firewall: report mode writes no file, --output is ignored.\n');
    }
    if (outputPath !== null) {
      await checkOutputPath(imagePath, outputPath, force);
    }

    const result = await cleanScreenshot(imagePath, { mode });
    if (outputPath !== null) {
      // 'wx' creates the file only if it does not exist yet, so a file that appears in the meantime
      // is never overwritten without --force.
      await writeFile(outputPath, result.image, { flag: force ? 'w' : 'wx' });
    }

    const report: CleanReport = {
      mode,
      findings: result.findings,
      isComplete: result.isComplete,
      incompleteReason: result.incompleteReason,
      changedPixelCount: result.changedPixelCount,
      isWholeImageFlattened: result.isWholeImageFlattened,
      textureAreas: result.textureAreas,
      outputFile: outputPath,
    };
    const output = options.json === true ? formatJsonReport(report) : formatHumanReport(report);
    streams.stdout.write(output);
    return exitCodeFor(result.findings, result.isComplete);
  } catch (error) {
    streams.stderr.write(`pixel-firewall: ${messageOf(error)}\n`);
    return EXIT_CODE_ERROR;
  }
}
