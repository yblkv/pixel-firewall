import { stat, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { encodeXrayGif } from './gif.js';
import type { XrayAnimation } from './types.js';

export type XrayFormat = 'png' | 'gif';

export function xrayFormatOf(outputPath: string): XrayFormat | null {
  const extension = extname(outputPath).toLowerCase();
  if (extension === '.png') {
    return 'png';
  }
  if (extension === '.gif') {
    return 'gif';
  }
  return null;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

// Checks the output name before the browser starts, so a wrong name costs nothing. An existing file is
// kept unless --force is given.
export async function assertXrayOutputPath(
  outputPath: string,
  force: boolean,
): Promise<XrayFormat> {
  const format = xrayFormatOf(outputPath);
  if (format === null) {
    throw new Error(`The X-ray file must end in .png or .gif: ${outputPath}`);
  }
  if (!force && (await fileExists(outputPath))) {
    throw new Error(`Output file already exists: ${outputPath}. Use --force to overwrite it.`);
  }
  return format;
}

// A PNG holds the last frame only, which is the result. The write uses 'wx' without --force, so a file
// that appears after the check is still never overwritten.
export async function writeXrayFile(
  outputPath: string,
  animation: XrayAnimation,
  format: XrayFormat,
  force: boolean,
): Promise<void> {
  const lastFrame = animation.frames.at(-1);
  if (lastFrame === undefined) {
    throw new Error('The X-ray has no frames to write');
  }
  const data = format === 'gif' ? await encodeXrayGif(animation) : lastFrame.png;
  await writeFile(outputPath, data, { flag: force ? 'w' : 'wx' });
}
