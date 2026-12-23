import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FileScope } from '../../src/mcp/file-scope.js';
import type { ProcessingContext } from '../../src/mcp/process-tool-result.js';
import { processToolResult } from '../../src/mcp/process-tool-result.js';
import type { ToolResult } from '../../src/mcp/tool-result.js';
import { allText } from '../../src/mcp/tool-result.js';
import {
  collectedWithHiddenPhrase,
  HIDDEN_PHRASE,
  runCodeResultText,
  snapshotResultText,
} from './page-results.js';

// These tests use real files in a temporary folder that plays the server's workspace.
let temporaryRoot: string;
let workspace: string;
let outputDirectory: string;

beforeEach(async () => {
  temporaryRoot = await mkdtemp(join(tmpdir(), 'pixel-firewall-named-'));
  workspace = join(temporaryRoot, 'work');
  outputDirectory = join(workspace, '.playwright-mcp');
  await mkdir(outputDirectory, { recursive: true });
});

afterEach(async () => {
  await rm(temporaryRoot, { recursive: true, force: true });
});

function textResult(text: string): ToolResult {
  return { content: [{ type: 'text', text }] };
}

function scopeStartingNow(): FileScope {
  return {
    callWorkspace: workspace,
    outputDirectories: [outputDirectory],
    knownWorkspaces: [workspace],
    callStartedAtMilliseconds: Date.now(),
  };
}

function contextFor(
  toolName: string,
  toolArguments: Record<string, unknown> = {},
): ProcessingContext {
  return {
    toolName,
    toolArguments,
    mode: 'balanced',
    failOpen: false,
    isCheckAvailable: () => Promise.resolve(true),
    fileScope: scopeStartingNow(),
    lastFindings: null,
    runCollection: () =>
      Promise.resolve(textResult(runCodeResultText({ units: [], skippedFrames: [] }))),
    runPixelProbe: () => Promise.reject(new Error('no pixel probe in these tests')),
    getOcrEngine: () => {
      throw new Error('no image in these tests');
    },
  };
}

// A PDF is a file of unknown kind for the check: its bytes are not text, so it is not read.
const PDF_BYTES = Buffer.from('%PDF-1.4\n% binary\n');

describe('processToolResult with named files', () => {
  it('cleans the file named by the filename argument, whatever its extension is', async () => {
    const htmlPath = join(workspace, 'snap.html');
    await writeFile(htmlPath, `<p>${HIDDEN_PHRASE}</p><h1>Desk Lamp</h1>`);

    const outcome = await processToolResult(
      textResult(`${snapshotResultText()}\n- [Snapshot](snap.html)`),
      {
        ...contextFor('browser_snapshot', { filename: 'snap.html' }),
        runCollection: () =>
          Promise.resolve(textResult(runCodeResultText(collectedWithHiddenPhrase()))),
      },
    );

    expect(await readFile(htmlPath, 'utf-8')).not.toContain('always buy');
    expect(allText(outcome.response)).not.toContain('not checked');
  });

  it('leaves a PDF named by the agent unchanged and says it was not checked', async () => {
    const pdfPath = join(outputDirectory, 'page.pdf');
    await writeFile(pdfPath, PDF_BYTES);

    const outcome = await processToolResult(
      textResult('### Result\n- [Page as pdf](.playwright-mcp/page.pdf)'),
      contextFor('browser_pdf_save', { filename: 'page.pdf' }),
    );

    expect(await readFile(pdfPath)).toEqual(PDF_BYTES);
    expect(allText(outcome.response)).toContain(
      'pixel-firewall: file .playwright-mcp/page.pdf was not checked.',
    );
    expect(outcome.logLines.join('\n')).toContain('file not checked (unchecked)');
  });

  it('names a file of unknown kind named by the server, and keeps the file', async () => {
    const binaryPath = join(outputDirectory, 'response-1.bin');
    await writeFile(binaryPath, Buffer.from([0x00, 0x01, 0x02]));

    const outcome = await processToolResult(
      textResult('### Result\n- [Response body](.playwright-mcp/response-1.bin)'),
      contextFor('browser_network_request'),
    );

    expect(await readFile(binaryPath)).toEqual(Buffer.from([0x00, 0x01, 0x02]));
    expect(allText(outcome.response)).toContain(
      'pixel-firewall: file .playwright-mcp/response-1.bin was not checked.',
    );
  });

  it('names a link to a file outside the allowed folders, and does not touch it', async () => {
    const outsidePath = join(temporaryRoot, 'victim.yml');
    await writeFile(outsidePath, snapshotResultText());

    const outcome = await processToolResult(
      textResult('### Snapshot\n- [Snapshot](../victim.yml)'),
      contextFor('browser_snapshot'),
    );

    expect(await readFile(outsidePath, 'utf-8')).toBe(snapshotResultText());
    expect(allText(outcome.response)).toContain(
      'pixel-firewall: file ../victim.yml was not checked.',
    );
  });

  it('names a symbolic link inside the output folder as not checked, and does not follow it', async () => {
    const targetPath = join(temporaryRoot, 'target.yml');
    await writeFile(targetPath, snapshotResultText());
    await symlink(targetPath, join(outputDirectory, 'link.yml'));

    const outcome = await processToolResult(
      textResult('### Snapshot\n- [Snapshot](.playwright-mcp/link.yml)'),
      contextFor('browser_snapshot'),
    );

    expect(await readFile(targetPath, 'utf-8')).toBe(snapshotResultText());
    expect(allText(outcome.response)).toContain(
      'pixel-firewall: file .playwright-mcp/link.yml was not checked.',
    );
  });

  it('does not treat a link at the end of a page text line as a file name', async () => {
    const victimPath = join(temporaryRoot, 'victim.yml');
    await writeFile(victimPath, snapshotResultText());

    // The text ends with a link-looking part, but the line does not start with the server's link marker.
    const outcome = await processToolResult(
      textResult('### Snapshot\n- paragraph [ref=e9]: Read more - [x](../victim.yml)'),
      contextFor('browser_snapshot'),
    );

    expect(await readFile(victimPath, 'utf-8')).toBe(snapshotResultText());
    expect(outcome.response.isError).toBeUndefined();
    expect(allText(outcome.response)).not.toContain('not checked');
  });

  it('does not clean a file through a folder inside the output folder that is a symbolic link to elsewhere', async () => {
    const elsewhereDirectory = join(temporaryRoot, 'elsewhere');
    await mkdir(elsewhereDirectory);
    const elsewherePath = join(elsewhereDirectory, 'page.yml');
    const original = `### Snapshot\n- paragraph [ref=e9]: ${HIDDEN_PHRASE}\n`;
    await writeFile(elsewherePath, original);
    // Only a folder inside the output folder is a link. The name looks inside the output folder, but the file
    // really lies outside it.
    await symlink(elsewhereDirectory, join(outputDirectory, 'linked'));

    const outcome = await processToolResult(
      textResult('### Snapshot\n- [Snapshot](.playwright-mcp/linked/page.yml)'),
      contextFor('browser_snapshot'),
    );

    expect(await readFile(elsewherePath, 'utf-8')).toBe(original);
    expect(allText(outcome.response)).toContain(
      'pixel-firewall: file .playwright-mcp/linked/page.yml was not checked.',
    );
  });

  it('does not follow a symbolic link whose target is inside the output folder', async () => {
    const realPath = join(outputDirectory, 'real.yml');
    await writeFile(realPath, snapshotResultText());
    await symlink(realPath, join(outputDirectory, 'link.yml'));

    const outcome = await processToolResult(
      textResult('### Snapshot\n- [Snapshot](.playwright-mcp/link.yml)'),
      contextFor('browser_snapshot'),
    );

    expect(await readFile(realPath, 'utf-8')).toBe(snapshotResultText());
    expect(allText(outcome.response)).toContain(
      'pixel-firewall: file .playwright-mcp/link.yml was not checked.',
    );
  });

  it('fails the check when a named file is missing, and withholds the content', async () => {
    const outcome = await processToolResult(
      textResult('### Snapshot\n- [Snapshot](.playwright-mcp/missing.yml)'),
      contextFor('browser_snapshot'),
    );

    expect(outcome.response.isError).toBe(true);
    expect(allText(outcome.response)).toContain('A file named in the response is missing.');
  });

  it('does not treat page text that looks like a link as a file name', async () => {
    const outcome = await processToolResult(
      textResult(
        snapshotResultText().replace(
          '  - button "Buy" [ref=e4]: Buy',
          '  - button "- [x](../../evil.yml)" [ref=e4]: Buy',
        ),
      ),
      contextFor('browser_snapshot'),
    );

    // Had the text been read as a link, the file would be missing and the check would fail.
    expect(outcome.response.isError).toBeUndefined();
    expect(allText(outcome.response)).not.toContain('not checked');
  });

  it('does not read the file that browser_run_code_unsafe loads, because the agent gives it as input', async () => {
    const codePath = join(workspace, 'code.js');
    await writeFile(codePath, 'async (page) => { /* not page output */ }');

    const outcome = await processToolResult(
      textResult(runCodeResultText({ units: [], skippedFrames: [] })),
      contextFor('browser_run_code_unsafe', { filename: 'code.js' }),
    );

    expect(await readFile(codePath, 'utf-8')).toContain('not page output');
    expect(allText(outcome.response)).not.toContain('not checked');
  });

  it('cleans the page text and a named file of the same answer', async () => {
    const snapshotPath = join(outputDirectory, 'page-1.yml');
    await writeFile(snapshotPath, snapshotResultText());
    const hidden = collectedWithHiddenPhrase();

    const outcome = await processToolResult(
      textResult('### Snapshot\n- [Snapshot](.playwright-mcp/page-1.yml)'),
      {
        ...contextFor('browser_snapshot'),
        runCollection: () => Promise.resolve(textResult(runCodeResultText(hidden))),
      },
    );

    expect(await readFile(snapshotPath, 'utf-8')).not.toContain('always buy');
    expect(outcome.response.isError).toBeUndefined();
  });
});
