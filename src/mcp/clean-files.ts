import { randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import { chmod, lstat, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { messageOf } from '../pixels/errors.js';
import { CheckFailure } from './check-failure.js';
import { type CleaningContext, cleanImage, cleanText, type TextKind } from './clean-content.js';
import { type FileKind, fileKindOf } from './file-kind.js';
import { candidatePathsOf } from './file-references.js';
import type { FileScope } from './file-scope.js';

// A file is cleaned only when it was modified during this tool call. Some file systems store times with
// a delay, so a small tolerance is allowed.
export const MODIFICATION_TOLERANCE_MILLISECONDS = 1000;

const IMAGE_MIME_TYPES: Readonly<Record<'png' | 'jpeg' | 'webp', string>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

// A file that the call names, with the name as it was written (for the note to the agent) and the kind of text
// it holds if it is text.
export interface FileToCheck {
  readonly path: string;
  readonly name: string;
  readonly textKind: TextKind;
}

// A named file that was not cleaned: it is not ours ('foreign'), or its content cannot be checked ('unchecked').
export interface SkippedFile {
  readonly name: string;
  readonly path: string;
  readonly reason: 'foreign' | 'unchecked';
}

// The agent's filename argument names a file in the call workspace. The server may have written nothing there
// (for example when a video is only written later), and then there is no content to check, so null is returned.
export async function locateArgumentFile(
  fileName: string,
  scope: FileScope,
): Promise<string | null> {
  const path = resolve(scope.callWorkspace, fileName);
  return (await exists(path)) ? path : null;
}

// A name in the response is where the server wrote the file, relative to the call workspace. A file that is not
// there is looked for in the other known workspaces. Still missing: the check fails, because hidden text could be
// in a file that was not read.
export async function locateReferencedFile(reference: string, scope: FileScope): Promise<string> {
  for (const candidate of candidatePathsOf(reference, scope.knownWorkspaces)) {
    if (await exists(candidate)) {
      return candidate;
    }
  }
  throw new CheckFailure('A file named in the response is missing.');
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

// True when the child path is the parent directory or inside it.
function isInside(child: string, parent: string): boolean {
  const relativePath = relative(parent, child);
  return (
    relativePath === '' ||
    (relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath))
  );
}

export type FileVerdict = 'ours' | 'foreign';

// Decides whether a named file is one this call produced. A file is ours when it is a regular file (not a
// symbolic link), its real location is inside one of the allowed directories, and it was modified during
// this call. A file named by the page is only a claim, so every other case is 'foreign' and is left alone.
// A file that should be there but is missing cannot be checked, and that is an error.
export async function verdictFor(
  path: string,
  allowedDirectories: readonly string[],
  callStartedAtMilliseconds: number,
): Promise<FileVerdict> {
  const absolutePath = resolve(path);
  const allowedDirectory = allowedDirectories.find((directory) =>
    isInside(absolutePath, resolve(directory)),
  );
  if (allowedDirectory === undefined) {
    return 'foreign';
  }
  let stats: Stats;
  try {
    stats = await lstat(absolutePath);
  } catch (error) {
    throw new CheckFailure('A file named in the response is missing.', { cause: error });
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    return 'foreign';
  }
  let realLocation: string;
  let realDirectory: string;
  try {
    realLocation = await realpath(absolutePath);
    realDirectory = await realpath(allowedDirectory);
  } catch {
    return 'foreign';
  }
  if (!isInside(realLocation, realDirectory)) {
    return 'foreign';
  }
  if (stats.mtimeMs < callStartedAtMilliseconds - MODIFICATION_TOLERANCE_MILLISECONDS) {
    return 'foreign';
  }
  return 'ours';
}

// Writes a file in place: the new content goes to a temporary file in the same folder, and then replaces the
// old one. A reader never sees a half-written file, and the old permissions are kept.
async function replaceFile(path: string, content: Buffer): Promise<void> {
  const temporaryPath = join(dirname(path), `.pixel-firewall-${randomUUID()}.tmp`);
  try {
    const permissions = (await lstat(path)).mode & 0o777;
    await writeFile(temporaryPath, content, { flag: 'wx' });
    await chmod(temporaryPath, permissions);
    await rename(temporaryPath, path);
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
}

export interface FileCleaning {
  readonly cleanedFileCount: number;
  readonly removedTextCount: number;
  readonly removedImageAreaCount: number;
  readonly withheldFrameCount: number;
  readonly removedRules: readonly string[];
  readonly skipped: readonly SkippedFile[];
}

interface OneFileCleaning {
  removedTextCount: number;
  removedImageAreaCount: number;
  withheldFrameCount: number;
  removedRules: string[];
}

// Cleans one file in place, by its content. The caller has checked that the file is ours and is not unknown.
async function cleanFileContent(
  path: string,
  kind: Exclude<FileKind, 'unknown'>,
  textKind: TextKind,
  context: CleaningContext,
): Promise<OneFileCleaning> {
  const content = await readFile(path);
  if (kind === 'text') {
    const original = content.toString('utf8');
    const cleaned = cleanText(original, context, textKind);
    if (context.mode !== 'report' && cleaned.text !== original) {
      await replaceFile(path, Buffer.from(cleaned.text, 'utf8'));
    }
    return {
      removedTextCount: cleaned.removedCount,
      removedImageAreaCount: 0,
      withheldFrameCount: cleaned.withheldFrameCount,
      removedRules: cleaned.removedCount > 0 ? [...(context.findings?.blockedRules ?? [])] : [],
    };
  }
  const cleaned = await cleanImage(content.toString('base64'), IMAGE_MIME_TYPES[kind], context);
  if (context.mode !== 'report') {
    await replaceFile(path, Buffer.from(cleaned.data, 'base64'));
  }
  return {
    removedTextCount: 0,
    removedImageAreaCount: cleaned.blockedAreaCount,
    withheldFrameCount: 0,
    removedRules: [...cleaned.blockedRules],
  };
}

// Cleans the files that the response names and the files the agent asked for. A file that is not ours, or whose
// content is of unknown kind, is skipped and reported. Any failure throws CheckFailure.
export async function cleanOwnFiles(
  files: readonly FileToCheck[],
  allowedDirectories: readonly string[],
  scope: FileScope,
  context: CleaningContext,
): Promise<FileCleaning> {
  let cleanedFileCount = 0;
  let removedTextCount = 0;
  let removedImageAreaCount = 0;
  let withheldFrameCount = 0;
  const removedRules = new Set<string>();
  const skipped: SkippedFile[] = [];
  for (const file of files) {
    const path = resolve(file.path);
    const verdict = await verdictFor(path, allowedDirectories, scope.callStartedAtMilliseconds);
    if (verdict === 'foreign') {
      skipped.push({ name: file.name, path, reason: 'foreign' });
      continue;
    }
    const kind = fileKindOf(
      await readFile(path).catch((error: unknown) => {
        throw new CheckFailure(
          `A file named in the response could not be read: ${messageOf(error)}`,
          {
            cause: error,
          },
        );
      }),
    );
    if (kind === 'unknown') {
      skipped.push({ name: file.name, path, reason: 'unchecked' });
      continue;
    }
    const cleaned = await cleanFileContent(path, kind, file.textKind, context).catch(
      (error: unknown) => {
        throw new CheckFailure(
          `A file named in the response could not be checked: ${messageOf(error)}`,
          { cause: error },
        );
      },
    );
    cleanedFileCount++;
    removedTextCount += cleaned.removedTextCount;
    removedImageAreaCount += cleaned.removedImageAreaCount;
    withheldFrameCount += cleaned.withheldFrameCount;
    for (const rule of cleaned.removedRules) {
      removedRules.add(rule);
    }
  }
  return {
    cleanedFileCount,
    removedTextCount,
    removedImageAreaCount,
    withheldFrameCount,
    removedRules: [...removedRules],
    skipped,
  };
}

// Deletes the files of this call when their content cannot be shown or checked. Only files that are ours
// are deleted, under the same rules as cleaning. Errors are ignored: the answer is already an error.
export async function discardOwnFiles(
  paths: readonly string[],
  allowedDirectories: readonly string[],
  callStartedAtMilliseconds: number,
): Promise<void> {
  for (const path of paths) {
    try {
      if ((await verdictFor(path, allowedDirectories, callStartedAtMilliseconds)) === 'ours') {
        await unlink(resolve(path));
      }
    } catch {
      // Missing or unreadable files need no removal.
    }
  }
}
