import { findsEveryDemoPhrase, scanDemoPage } from '../demo/run-demo.js';
import { messageOf } from '../pixels/errors.js';
import { DEFAULT_SCREENSHOT_MODE } from '../pixels/types.js';
import { formatScanHuman } from '../report/format-scan-human.js';
import { EXIT_CODE_CLEAN, EXIT_CODE_ERROR } from '../report/report.js';
import { createXrayAnimation } from '../xray/create-xray.js';
import { assertXrayOutputPath, writeXrayFile } from '../xray/output.js';
import type { CliStreams } from './streams.js';

export const DEFAULT_DEMO_OUTPUT = 'pixel-firewall-demo.gif';

export interface DemoCommandOptions {
  readonly output: string;
  readonly force?: boolean;
}

// Scans the built-in demo page, writes its X-ray as a GIF and prints the report. The exit code is 0
// when the planted attacks were found, which is what the demo is for. It is 2 when the demo did not
// find them all, because then the tool itself did not work as expected.
export async function runDemoCommand(
  options: DemoCommandOptions,
  streams: CliStreams,
): Promise<number> {
  try {
    const force = options.force === true;
    const format = await assertXrayOutputPath(options.output, force);
    if (format !== 'gif') {
      throw new Error(`The demo writes an animated GIF. Use a .gif file name: ${options.output}`);
    }

    const result = await scanDemoPage();
    if (result.screenshot === null) {
      throw new Error('The demo page was not captured in time. Run the demo again.');
    }
    const animation = await createXrayAnimation({
      findings: result.findings,
      screenshot: result.screenshot,
      incompleteReasons: result.incompleteReasons,
    });
    await writeXrayFile(options.output, animation, format, force);

    streams.stdout.write(
      formatScanHuman({ mode: DEFAULT_SCREENSHOT_MODE, result, xrayFile: options.output }),
    );
    if (!findsEveryDemoPhrase(result)) {
      streams.stderr.write(
        'pixel-firewall: the demo did not find every planted phrase, so the demo did not work.\n',
      );
      return EXIT_CODE_ERROR;
    }
    return EXIT_CODE_CLEAN;
  } catch (error) {
    streams.stderr.write(`pixel-firewall: ${messageOf(error)}\n`);
    return EXIT_CODE_ERROR;
  }
}
