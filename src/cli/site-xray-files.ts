import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { messageOf } from '../pixels/errors.js';
import type { ReviewedFinding } from '../pixels/types.js';
import { shortenAddress } from '../site/url-rules.js';
import { createXrayAnimation } from '../xray/create-xray.js';
import { writeXrayFile } from '../xray/output.js';

// Drawing an X-ray takes a few seconds and a file of hundreds of kilobytes. More than this many pages with
// blocked text are listed in the report, but not drawn.
export const MAXIMUM_SITE_XRAY_FILES = 20;
const SLUG_LENGTH = 60;

// A page with blocked text, kept until the crawl ends so its X-ray can be drawn after the browser closed.
export interface BlockedPageCapture {
  readonly finalUrl: string;
  readonly findings: readonly ReviewedFinding[];
  readonly screenshot: Buffer;
}

// The file name is a page number and the address reduced to letters and digits. Nothing from the page
// can add a folder, a dot or a control character to the name.
export function xrayFileNameOf(pageNumber: number, finalUrl: string): string {
  const url = new URL(finalUrl);
  const slug = `${url.hostname}${url.pathname}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_LENGTH)
    .replace(/-+$/, '');
  const pagePart = String(pageNumber).padStart(2, '0');
  return `page-${pagePart}-${slug === '' ? 'page' : slug}.gif`;
}

// The folder must not be a file. A missing folder is created when the first X-ray is written.
export async function assertXrayFolder(folder: string): Promise<void> {
  try {
    const existing = await stat(folder);
    if (!existing.isDirectory()) {
      throw new Error(`The X-ray folder is a file, not a folder: ${folder}`);
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return;
    }
    throw error;
  }
}

// Without --force an existing file is kept; the message says how to overwrite it.
function describeWriteError(error: unknown): string {
  if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
    return 'the file already exists; use --force to overwrite it';
  }
  return messageOf(error);
}

// Draws one X-ray per page, one after another, so only one browser runs at a time. A page that fails is
// reported and the others are still drawn.
export async function writeSiteXrays(
  captures: readonly BlockedPageCapture[],
  folder: string,
  force: boolean,
): Promise<{ files: string[]; problems: string[] }> {
  await mkdir(folder, { recursive: true });
  const files: string[] = [];
  const problems: string[] = [];
  for (const [index, capture] of captures.entries()) {
    const filePath = join(folder, xrayFileNameOf(index + 1, capture.finalUrl));
    try {
      // The page's own incomplete reasons are kept only as text in the site result, so the X-ray does not
      // show the CHECK INCOMPLETE line. The page status is still in the report.
      const animation = await createXrayAnimation({
        findings: capture.findings,
        screenshot: capture.screenshot,
        incompleteReasons: [],
      });
      await writeXrayFile(filePath, animation, 'gif', force);
      files.push(filePath);
    } catch (error) {
      problems.push(`${shortenAddress(capture.finalUrl)}: ${describeWriteError(error)}`);
    }
  }
  return { files, problems };
}
