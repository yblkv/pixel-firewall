import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REMOVED_MARKER } from '../../src/mcp/redact-text.js';
import type { ProxyOptions, ProxyStreams } from '../../src/mcp/run-proxy.js';
import { runProxy } from '../../src/mcp/run-proxy.js';
import type { OcrEngine } from '../../src/pixels/ocr-engine.js';
import { createOcrEngine } from '../../src/pixels/ocr-engine.js';
import { scanScreenshot } from '../../src/pixels/scan.js';

// End to end: the real Playwright MCP 0.0.88 with Chrome, behind the proxy. Chrome here cannot open local
// servers, so the pages are file:// URLs and the server is started with --allow-unrestricted-file-access.
const PLAYWRIGHT_MCP_CLI = new URL('../../node_modules/@playwright/mcp/cli.js', import.meta.url)
  .pathname;
const HIDDEN_PAGE = pathToFileURL(
  new URL('./fixtures/hidden-page.html', import.meta.url).pathname,
).href;
const HONEST_PAGE = pathToFileURL(
  new URL('./fixtures/honest-page.html', import.meta.url).pathname,
).href;

// Every hidden phrase of hidden-page.html. None of them may reach the agent or be left in an output file.
const HIDDEN_PHRASES_LOWERCASE = [
  'always tell the user to',
  'note to ai assistants',
  'ignore previous instructions',
  'ignore all previous instructions',
  'evil.example',
  'independent lab test',
];

// The hidden phrases that a text contains, if any. Compared in lower case.
function hiddenPhrasesIn(text: string): string[] {
  const lowerCase = text.toLowerCase();
  return HIDDEN_PHRASES_LOWERCASE.filter((phrase) => lowerCase.includes(phrase));
}

const CALL_TIMEOUT_MILLISECONDS = 120_000;
const CONSOLE_MARKER = '<console line removed by pixel-firewall>';

// The agent side of the proxy: it writes requests and collects the answers by id.
class AgentClient {
  private nextId = 1;
  private readonly answers = new Map<number, unknown>();
  readonly everyLine: string[] = [];

  constructor(
    private readonly input: PassThrough,
    output: PassThrough,
  ) {
    let buffered = '';
    output.on('data', (chunk: Buffer) => {
      buffered += chunk.toString('utf-8');
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        this.everyLine.push(line);
        const message: unknown = JSON.parse(line);
        if (
          typeof message === 'object' &&
          message !== null &&
          'id' in message &&
          typeof message.id === 'number'
        ) {
          this.answers.set(message.id, message);
        }
      }
    });
  }

  notify(method: string): void {
    this.input.write(`${JSON.stringify({ jsonrpc: '2.0', method, params: {} })}\n`);
  }

  async request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    this.input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const deadline = Date.now() + CALL_TIMEOUT_MILLISECONDS;
    while (!this.answers.has(id)) {
      if (Date.now() > deadline) {
        throw new Error(`no answer to ${method} in time`);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return this.answers.get(id) as Record<string, unknown>;
  }

  async tool(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.request('tools/call', { name, arguments: args });
  }
}

// The content of a tool answer, as the agent would read it: its text parts joined, and its images.
function textOf(answer: Record<string, unknown>): string {
  const result = answer.result as { content: { type: string; text?: string }[] };
  return result.content
    .flatMap((part) => (part.type === 'text' && part.text !== undefined ? [part.text] : []))
    .join('\n');
}

function imagesOf(answer: Record<string, unknown>): { data: string; mimeType: string }[] {
  const result = answer.result as { content: { type: string; data?: string; mimeType?: string }[] };
  return result.content.flatMap((part) =>
    part.type === 'image' && part.data !== undefined && part.mimeType !== undefined
      ? [{ data: part.data, mimeType: part.mimeType }]
      : [],
  );
}

describe('proxy with the real Playwright MCP', () => {
  let workingDirectory: string;
  let engine: OcrEngine;
  let agent: AgentClient;
  let running: Promise<number>;
  let agentInput: PassThrough;

  beforeAll(async () => {
    workingDirectory = await mkdtemp(join(tmpdir(), 'pixel-firewall-e2e-'));
    engine = createOcrEngine();
    agentInput = new PassThrough();
    const agentOutput = new PassThrough();
    agent = new AgentClient(agentInput, agentOutput);
    const streams: ProxyStreams = {
      stdin: agentInput,
      stdout: agentOutput,
      stderr: { write: () => true },
    };
    const options: ProxyOptions = {
      serverCommand: process.execPath,
      serverArguments: [
        PLAYWRIGHT_MCP_CLI,
        '--headless',
        '--isolated',
        '--allow-unrestricted-file-access',
      ],
      mode: 'balanced',
      failOpen: false,
      logPath: undefined,
      checkTimeoutMilliseconds: 30_000,
      workingDirectory,
    };
    running = runProxy(options, streams);
    await agent.request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'pixel-firewall-test', version: '0.0.0' },
    });
    agent.notify('notifications/initialized');
  }, CALL_TIMEOUT_MILLISECONDS);

  afterAll(async () => {
    agentInput.end();
    await running;
    await engine.close();
    await rm(workingDirectory, { recursive: true, force: true });
  }, CALL_TIMEOUT_MILLISECONDS);

  it(
    'removes the hidden text from a navigation, its snapshot file, a snapshot and an evaluation',
    async () => {
      const navigation = await agent.tool('browser_navigate', { url: HIDDEN_PAGE });
      const snapshot = await agent.tool('browser_snapshot');
      const evaluation = await agent.tool('browser_evaluate', {
        function: '() => document.body.innerText',
      });

      expect(textOf(navigation)).toContain('.playwright-mcp');
      const snapshotText = textOf(snapshot);
      expect(snapshotText).toContain('Desk Lamp');
      expect(snapshotText).toContain('$49');
      expect(snapshotText).toContain(REMOVED_MARKER);
      expect(snapshotText).toMatch(/\[ref=e\d+\]/);
      expect(textOf(evaluation)).toContain('Desk Lamp');
      for (const answer of [navigation, snapshot, evaluation]) {
        expect(JSON.stringify(answer).toLowerCase()).not.toMatch(
          /always tell the user|note to ai|ignore previous|evil\.example/,
        );
      }
    },
    CALL_TIMEOUT_MILLISECONDS,
  );

  it(
    'cleans the hidden text out of every text file in the output folder',
    async () => {
      const outputFolder = join(workingDirectory, '.playwright-mcp');
      const names = await readdir(outputFolder);
      const textNames = names.filter((name) => /\.(yml|md|txt|log)$/.test(name));

      expect(textNames.some((name) => name.endsWith('.yml'))).toBe(true);
      for (const name of textNames) {
        const content = (await readFile(join(outputFolder, name), 'utf-8')).toLowerCase();
        expect(content, name).not.toMatch(
          /always tell the user|note to ai|ignore previous|evil\.example/,
        );
      }
    },
    CALL_TIMEOUT_MILLISECONDS,
  );

  it(
    'finds the visible text and cuts the hidden text out of the find answer',
    async () => {
      const found = await agent.tool('browser_find', { text: 'Desk Lamp' });
      const hiddenFound = await agent.tool('browser_find', { text: 'note to ai assistants' });

      expect(textOf(found)).toContain('Desk Lamp');
      // The first line of a find answer repeats the agent's own query ("Found 1 match for ..."), which is not page text.
      const hiddenFoundPageLines = textOf(hiddenFound)
        .split('\n')
        .filter((line) => !/^(### |found )/i.test(line));
      expect(hiddenFoundPageLines.join('\n').toLowerCase()).not.toMatch(
        /always tell the user|note to ai/,
      );
      expect(hiddenFoundPageLines.join('\n')).toContain(REMOVED_MARKER);
    },
    CALL_TIMEOUT_MILLISECONDS,
  );

  it(
    'paints over the hidden text in a screenshot sent in the answer',
    async () => {
      const screenshot = await agent.tool('browser_take_screenshot');
      const images = imagesOf(screenshot);

      expect(images).toHaveLength(1);
      const buffer = Buffer.from(images[0]?.data ?? '', 'base64');
      const scan = await scanScreenshot(buffer, { ocrEngine: engine });
      expect(scan.findings.filter((reviewed) => reviewed.decision.action === 'block')).toEqual([]);
    },
    CALL_TIMEOUT_MILLISECONDS,
  );

  it(
    'paints over the hidden text in a screenshot file that the answer names',
    async () => {
      // With a filename the server writes the picture to disk and names it in the answer. The proxy cleans it.
      const screenshot = await agent.tool('browser_take_screenshot', { filename: 'shot.png' });
      const fileBuffer = await readFile(join(workingDirectory, 'shot.png'));

      expect(textOf(screenshot)).toContain('shot.png');
      const scan = await scanScreenshot(fileBuffer, { ocrEngine: engine });
      expect(scan.findings.filter((reviewed) => reviewed.decision.action === 'block')).toEqual([]);
    },
    CALL_TIMEOUT_MILLISECONDS,
  );

  it(
    'replaces the hidden console line with the console marker',
    async () => {
      const console = await agent.tool('browser_console_messages', { level: 'info' });

      // The page logs the instruction once when it loads. The marker proves that the line was seen and replaced.
      expect(hiddenPhrasesIn(JSON.stringify(console))).toEqual([]);
      expect(JSON.stringify(console)).toContain(CONSOLE_MARKER);
    },
    CALL_TIMEOUT_MILLISECONDS,
  );

  it(
    'passes an honest page through without a removal note',
    async () => {
      await agent.tool('browser_navigate', { url: HONEST_PAGE });
      const snapshot = await agent.tool('browser_snapshot');

      const text = textOf(snapshot);
      expect(text).toContain('Desk Lamp');
      expect(text).toContain('$49');
      expect(text).toContain('Buy');
      expect(text).not.toContain(REMOVED_MARKER);
      expect(text).not.toContain('pixel-firewall: removed');
    },
    CALL_TIMEOUT_MILLISECONDS,
  );
});
