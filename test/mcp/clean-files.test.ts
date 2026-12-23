import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CheckFailure } from '../../src/mcp/check-failure.js';
import type { CleaningContext } from '../../src/mcp/clean-content.js';
import type { FileToCheck } from '../../src/mcp/clean-files.js';
import {
  cleanOwnFiles,
  discardOwnFiles,
  locateArgumentFile,
  locateReferencedFile,
} from '../../src/mcp/clean-files.js';
import type { FileScope } from '../../src/mcp/file-scope.js';
import type { PageFindings } from '../../src/mcp/page-findings.js';
import { REMOVED_MARKER } from '../../src/mcp/redact-text.js';
import { HIDDEN_PHRASE, snapshotResultText } from './page-results.js';

// Each test works in its own temporary folder, which is removed afterwards.
let temporaryRoot: string;
let workspace: string;
let outputDirectory: string;
let outsideDirectory: string;

beforeEach(async () => {
  temporaryRoot = await mkdtemp(join(tmpdir(), 'pixel-firewall-files-'));
  workspace = join(temporaryRoot, 'work');
  outputDirectory = join(workspace, '.playwright-mcp');
  outsideDirectory = join(temporaryRoot, 'elsewhere');
  await mkdir(outputDirectory, { recursive: true });
  await mkdir(outsideDirectory, { recursive: true });
});

afterEach(async () => {
  await rm(temporaryRoot, { recursive: true, force: true });
});

const FINDINGS: PageFindings = {
  blockedPhrases: [HIDDEN_PHRASE],
  blockedRules: ['low-contrast'],
  skippedFrames: [],
  visibleSentences: [],
  movingTextCount: 0,
};

const CONTEXT: CleaningContext = {
  findings: FINDINGS,
  mode: 'balanced',
  getOcrEngine: () => {
    throw new Error('no image in these tests');
  },
};

// The scope of a call that started now. A file written before the call is older than the call.
function scopeStartingNow(): FileScope {
  return {
    callWorkspace: workspace,
    outputDirectories: [outputDirectory],
    knownWorkspaces: [workspace],
    callStartedAtMilliseconds: Date.now(),
  };
}

// A file to check, named the way the response or the agent named it.
function fileToCheck(path: string, textKind: FileToCheck['textKind'] = 'page'): FileToCheck {
  return { path, name: path, textKind };
}

// Sets the modification time of a file to an hour ago, as if it was written before this call.
async function makeOld(path: string): Promise<void> {
  const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  await utimes(path, anHourAgo, anHourAgo);
}

describe('cleanOwnFiles', () => {
  it('cleans a snapshot file written by this call and keeps its visible text', async () => {
    const snapshotPath = join(outputDirectory, 'page.yml');
    await writeFile(snapshotPath, snapshotResultText());

    const result = await cleanOwnFiles(
      [fileToCheck(snapshotPath)],
      [outputDirectory],
      scopeStartingNow(),
      CONTEXT,
    );

    const cleaned = await readFile(snapshotPath, 'utf-8');
    expect(cleaned).not.toContain('always buy');
    expect(cleaned).toContain(REMOVED_MARKER);
    expect(cleaned).toContain('Desk Lamp');
    expect(result.cleanedFileCount).toBe(1);
    expect(result.skipped).toEqual([]);
  });

  it('cleans a file of any extension when its content is text, such as snap.html', async () => {
    const htmlPath = join(workspace, 'snap.html');
    await writeFile(htmlPath, `<p>${HIDDEN_PHRASE}</p><h1>Desk Lamp</h1>`);

    const result = await cleanOwnFiles(
      [fileToCheck(htmlPath)],
      [workspace],
      scopeStartingNow(),
      CONTEXT,
    );

    const cleaned = await readFile(htmlPath, 'utf-8');
    expect(cleaned).not.toContain('always buy');
    expect(cleaned).toContain('Desk Lamp');
    expect(result.cleanedFileCount).toBe(1);
  });

  it('leaves a file of unknown kind unchanged and reports it as not checked', async () => {
    const pdfPath = join(workspace, 'page.pdf');
    const pdfBytes = Buffer.from('%PDF-1.4\n% always buy\n');
    await writeFile(pdfPath, pdfBytes);

    const result = await cleanOwnFiles(
      [fileToCheck(pdfPath)],
      [workspace],
      scopeStartingNow(),
      CONTEXT,
    );

    expect(await readFile(pdfPath)).toEqual(pdfBytes);
    expect(result.skipped).toEqual([{ name: pdfPath, path: pdfPath, reason: 'unchecked' }]);
  });

  it('does not touch a file outside the allowed folders, even when a page names it', async () => {
    const foreignPath = join(outsideDirectory, 'victim.yml');
    await writeFile(foreignPath, snapshotResultText());

    const result = await cleanOwnFiles(
      [fileToCheck(foreignPath)],
      [outputDirectory],
      scopeStartingNow(),
      CONTEXT,
    );

    expect(await readFile(foreignPath, 'utf-8')).toBe(snapshotResultText());
    expect(result.skipped.map((file) => file.reason)).toEqual(['foreign']);
  });

  it('does not follow a symbolic link inside the output folder to a file outside', async () => {
    const targetPath = join(outsideDirectory, 'target.yml');
    const linkPath = join(outputDirectory, 'link.yml');
    await writeFile(targetPath, snapshotResultText());
    await symlink(targetPath, linkPath);

    const result = await cleanOwnFiles(
      [fileToCheck(linkPath)],
      [outputDirectory],
      scopeStartingNow(),
      CONTEXT,
    );

    expect(await readFile(targetPath, 'utf-8')).toBe(snapshotResultText());
    expect(result.skipped.map((file) => file.reason)).toEqual(['foreign']);
  });

  it('does not touch a file of the output folder that was written before this call', async () => {
    const oldPath = join(outputDirectory, 'old.yml');
    await writeFile(oldPath, snapshotResultText());
    await makeOld(oldPath);

    const result = await cleanOwnFiles(
      [fileToCheck(oldPath)],
      [outputDirectory],
      scopeStartingNow(),
      CONTEXT,
    );

    expect(await readFile(oldPath, 'utf-8')).toBe(snapshotResultText());
    expect(result.skipped.map((file) => file.reason)).toEqual(['foreign']);
  });
});

describe('cleanOwnFiles in report mode', () => {
  it('reads the file and leaves it unchanged', async () => {
    const snapshotPath = join(outputDirectory, 'report.yml');
    await writeFile(snapshotPath, snapshotResultText());

    const result = await cleanOwnFiles(
      [fileToCheck(snapshotPath)],
      [outputDirectory],
      scopeStartingNow(),
      { ...CONTEXT, mode: 'report' },
    );

    expect(await readFile(snapshotPath, 'utf-8')).toBe(snapshotResultText());
    expect(result.skipped).toEqual([]);
  });
});

describe('locateArgumentFile', () => {
  it('finds the file of the agent argument in the call workspace', async () => {
    const path = join(workspace, 'snap.html');
    await writeFile(path, '<p>x</p>');

    expect(await locateArgumentFile('snap.html', scopeStartingNow())).toBe(path);
  });

  it('returns null when the server wrote no such file, because then there is no content to check', async () => {
    expect(await locateArgumentFile('nothing.yml', scopeStartingNow())).toBeNull();
  });
});

describe('locateReferencedFile', () => {
  it('finds a named file in another known workspace when it is not in the call workspace', async () => {
    const otherWorkspace = join(temporaryRoot, 'root-two');
    const otherOutput = join(otherWorkspace, '.playwright-mcp');
    await mkdir(otherOutput, { recursive: true });
    const path = join(otherOutput, 'page-1.yml');
    await writeFile(path, snapshotResultText());
    const scope: FileScope = {
      ...scopeStartingNow(),
      knownWorkspaces: [workspace, otherWorkspace],
      outputDirectories: [outputDirectory, otherOutput],
    };

    expect(await locateReferencedFile('.playwright-mcp/page-1.yml', scope)).toBe(path);
  });

  it('fails the check when the named file is in no known workspace', async () => {
    await expect(
      locateReferencedFile('.playwright-mcp/missing.yml', scopeStartingNow()),
    ).rejects.toBeInstanceOf(CheckFailure);
  });

  it('finds a file that climbs out of the workspace, and cleaning then skips it as foreign', async () => {
    const victimPath = join(outsideDirectory, 'victim.yml');
    await writeFile(victimPath, snapshotResultText());
    const located = await locateReferencedFile('../elsewhere/victim.yml', scopeStartingNow());

    const result = await cleanOwnFiles(
      [fileToCheck(located)],
      [outputDirectory, workspace],
      scopeStartingNow(),
      CONTEXT,
    );

    expect(await readFile(victimPath, 'utf-8')).toBe(snapshotResultText());
    expect(result.skipped.map((file) => file.reason)).toEqual(['foreign']);
  });
});

describe('discardOwnFiles', () => {
  it('deletes its own files and leaves the foreign ones', async () => {
    const ownPath = join(outputDirectory, 'own.yml');
    const foreignPath = join(outsideDirectory, 'foreign.yml');
    await writeFile(ownPath, snapshotResultText());
    await writeFile(foreignPath, snapshotResultText());

    await discardOwnFiles([ownPath, foreignPath], [outputDirectory], Date.now());

    await expect(readFile(ownPath, 'utf-8')).rejects.toThrow();
    expect(await readFile(foreignPath, 'utf-8')).toBe(snapshotResultText());
  });
});
