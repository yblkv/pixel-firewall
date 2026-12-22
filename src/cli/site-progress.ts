import { escapeTerminalText } from '../report/escape-terminal.js';
import type { SiteScanProgress } from '../site/site-types.js';
import { shortenAddress } from '../site/url-rules.js';
import type { TextSink } from './streams.js';

// Clears the current terminal line and returns the cursor to its start, so the progress line is redrawn.
const ERASE_LINE_AND_RETURN = '\r\x1b[2K';
const PROGRESS_ADDRESS_LENGTH = 100;

export interface SiteProgressReporter {
  update(progress: SiteScanProgress): void;
  // Ends the progress line, so the report that follows starts on a new line.
  finish(): void;
}

function lineOf(progress: SiteScanProgress): string {
  const address = escapeTerminalText(
    // Cut by characters, not by UTF-16 units, so an emoji or a rare letter is never split in two.
    Array.from(shortenAddress(progress.currentUrl)).slice(0, PROGRESS_ADDRESS_LENGTH).join(''),
  );
  return `Checking page ${progress.checkedCount + 1} (${progress.queuedCount} waiting): ${address}`;
}

// A terminal gets one line that is redrawn in place. Any other output (a file, a pipe, a CI log) gets one
// line per page, because a redrawn line would fill such a log with control characters.
export function createSiteProgressReporter(
  stderr: TextSink,
  isTerminal: boolean,
): SiteProgressReporter {
  let isLineOpen = false;
  return {
    update(progress: SiteScanProgress): void {
      if (isTerminal) {
        stderr.write(`${ERASE_LINE_AND_RETURN}${lineOf(progress)}`);
        isLineOpen = true;
      } else {
        stderr.write(`${lineOf(progress)}\n`);
      }
    },
    finish(): void {
      if (isLineOpen) {
        stderr.write('\n');
        isLineOpen = false;
      }
    },
  };
}
