import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  JSONRPCMessage,
  JSONRPCNotification,
  JSONRPCRequest,
  JSONRPCResponse,
} from '@modelcontextprotocol/server';
import { isJSONRPCNotification, isJSONRPCRequest } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RelayOptions } from '../../src/mcp/relay.js';
import { ProxyRelay } from '../../src/mcp/relay.js';
import {
  collectedWithHiddenPhrase,
  HIDDEN_PHRASE,
  runCodeResultText,
  snapshotResultText,
} from './page-results.js';

// The fake server answers every request it gets, unless the test says otherwise. It is a function that
// looks at a message the proxy sent to the server and returns the answer, or null for no answer.
type OutgoingMessage = JSONRPCRequest | JSONRPCNotification;
type Responder = (message: OutgoingMessage) => JSONRPCMessage | null;

interface Harness {
  readonly relay: ProxyRelay;
  readonly agentMessages: JSONRPCMessage[];
  readonly serverMessages: JSONRPCMessage[];
  readonly logLines: string[];
}

const DEFAULT_OPTIONS: RelayOptions = {
  mode: 'balanced',
  failOpen: false,
  checkTimeoutMilliseconds: 2000,
  cancelledCallReleaseMilliseconds: 30000,
  workingDirectory: '/nonexistent-working-directory',
  serverArguments: [],
};

function createHarness(responder: Responder, options: Partial<RelayOptions> = {}): Harness {
  const agentMessages: JSONRPCMessage[] = [];
  const serverMessages: JSONRPCMessage[] = [];
  const logLines: string[] = [];
  let relay: ProxyRelay | null = null;
  relay = new ProxyRelay(
    { ...DEFAULT_OPTIONS, ...options },
    {
      toAgent: (message) => {
        agentMessages.push(message);
        return Promise.resolve();
      },
      toServer: async (message) => {
        serverMessages.push(message);
        // Answers only go to the server from the agent, and these tests send none, so only requests are answered.
        if (!isJSONRPCRequest(message) && !isJSONRPCNotification(message)) {
          return;
        }
        const answer = responder(message);
        if (answer !== null) {
          await relay?.fromServer(answer);
        }
      },
      log: {
        message: (text) => logLines.push(text),
        findings: (toolName) => logLines.push(`findings ${toolName}`),
      },
    },
  );
  return { relay, agentMessages, serverMessages, logLines };
}

// Waits until the condition is true. Relay work runs asynchronously, so a test waits for it.
// The limit is long: a loaded machine can take seconds to pass a message along. A successful wait returns at once,
// so the long limit only matters when something is really stuck.
async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('the condition did not become true in time');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function request(
  id: number | string,
  method: string,
  params: Record<string, unknown> = {},
): JSONRPCMessage {
  return { jsonrpc: '2.0', id, method, params };
}

function resultOf(id: number | string, result: Record<string, unknown>): JSONRPCMessage {
  return { jsonrpc: '2.0', id, result };
}

function toolResultText(text: string): Record<string, unknown> {
  return { content: [{ type: 'text', text }] };
}

// Answers like Playwright MCP 0.0.88: the tool list has the collection tool, snapshots carry the hidden phrase.
function playwrightLikeResponder(
  overrides: Record<string, Record<string, unknown>> = {},
): Responder {
  return (message) => {
    if (!isJSONRPCRequest(message)) {
      return null;
    }
    if (message.method === 'tools/list') {
      return resultOf(message.id, {
        tools: [{ name: 'browser_run_code_unsafe' }, { name: 'browser_snapshot' }],
      });
    }
    if (message.method === 'tools/call') {
      const params = message.params as { name: string };
      if (params.name === 'browser_run_code_unsafe') {
        return resultOf(message.id, toolResultText(runCodeResultText(collectedWithHiddenPhrase())));
      }
      return resultOf(message.id, overrides[params.name] ?? toolResultText(snapshotResultText()));
    }
    return resultOf(message.id, {});
  };
}

// True for the page check request, which the proxy sends to the server by itself.
function isCollectionCall(message: OutgoingMessage): boolean {
  return (
    message.method === 'tools/call' &&
    (message.params as { name: string }).name === 'browser_run_code_unsafe'
  );
}

// True for a request that the proxy itself sent: its ids carry the proxy's prefix.
function isOwnRequest(message: JSONRPCMessage): boolean {
  return (
    'id' in message && typeof message.id === 'string' && message.id.startsWith('pixel-firewall-')
  );
}

// Every message the agent receives, as one string, to look for leaks.
function everythingSentToAgent(harness: Harness): string {
  return JSON.stringify(harness.agentMessages);
}

describe('ProxyRelay: forwarding', () => {
  it('passes requests to the server and answers to the agent unchanged', async () => {
    const harness = createHarness(() => null);
    const initialize = request(1, 'initialize', { protocolVersion: '2025-11-25' });

    await harness.relay.fromAgent(initialize);
    await harness.relay.fromServer(resultOf(1, { serverInfo: { name: 'Playwright' } }));

    // The initialize answer makes the proxy ask for the tool list once, so that is its own request.
    expect(harness.serverMessages.filter((message) => !isOwnRequest(message))).toEqual([
      initialize,
    ]);
    expect(harness.agentMessages).toEqual([resultOf(1, { serverInfo: { name: 'Playwright' } })]);
  });

  it('keeps the ids of the agent as they are', async () => {
    const harness = createHarness(playwrightLikeResponder());

    await harness.relay.fromAgent(
      request('call-with-text-id', 'tools/call', { name: 'browser_snapshot', arguments: {} }),
    );
    await waitFor(() => harness.agentMessages.length === 1);

    expect(harness.agentMessages[0]).toMatchObject({ id: 'call-with-text-id' });
  });

  it("never sends the proxy's own answers or requests to the agent", async () => {
    const harness = createHarness(playwrightLikeResponder());

    await harness.relay.fromAgent(
      request(5, 'tools/call', { name: 'browser_snapshot', arguments: {} }),
    );
    await waitFor(() => harness.agentMessages.length === 1);

    const ids = harness.agentMessages.map((message) => ('id' in message ? message.id : undefined));
    expect(ids).toEqual([5]);
    // The proxy did send its own requests to the server (the tool list and the page check).
    expect(
      harness.serverMessages.some(
        (message) => 'id' in message && String(message.id).startsWith('pixel-firewall-'),
      ),
    ).toBe(true);
  });
});

describe('ProxyRelay: tool calls', () => {
  it('runs one tool call at a time, because the server has one page', async () => {
    const pending: JSONRPCMessage[] = [];
    const harness = createHarness((message) => {
      if (message.method === 'tools/call') {
        pending.push(message);
        return null;
      }
      return null;
    });

    await harness.relay.fromAgent(
      request(10, 'tools/call', { name: 'browser_click', arguments: {} }),
    );
    await harness.relay.fromAgent(
      request(11, 'tools/call', { name: 'browser_click', arguments: {} }),
    );
    await waitFor(() => pending.length === 1);

    expect(pending.map((message) => ('id' in message ? message.id : null))).toEqual([10]);
    await harness.relay.fromServer(resultOf(10, toolResultText('clicked')));
    await waitFor(() => pending.length === 2);
    expect(pending.map((message) => ('id' in message ? message.id : null))).toEqual([10, 11]);
  });

  it('drops a cancelled queued call without sending it to the server', async () => {
    const pending: JSONRPCMessage[] = [];
    const playwright = playwrightLikeResponder();
    const harness = createHarness((message) => {
      if (message.method === 'tools/call' && !isCollectionCall(message)) {
        pending.push(message);
        return null;
      }
      return playwright(message);
    });

    await harness.relay.fromAgent(
      request(20, 'tools/call', { name: 'browser_click', arguments: {} }),
    );
    await harness.relay.fromAgent(
      request(21, 'tools/call', { name: 'browser_click', arguments: {} }),
    );
    await waitFor(() => pending.length === 1);
    await harness.relay.fromAgent({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 21 },
    });
    await harness.relay.fromServer(resultOf(20, toolResultText('clicked')));
    await waitFor(() => harness.agentMessages.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(pending.map((message) => ('id' in message ? message.id : null))).toEqual([20]);
    expect(harness.agentMessages.map((message) => ('id' in message ? message.id : null))).toEqual([
      20,
    ]);
  });

  it('does not send the answer of a call that the agent cancelled while it ran', async () => {
    const pending: JSONRPCMessage[] = [];
    const harness = createHarness((message) => {
      if (message.method === 'tools/call') {
        pending.push(message);
      }
      return null;
    });

    await harness.relay.fromAgent(
      request(30, 'tools/call', { name: 'browser_click', arguments: {} }),
    );
    await waitFor(() => pending.length === 1);
    await harness.relay.fromAgent({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 30 },
    });
    await harness.relay.fromServer(resultOf(30, toolResultText('clicked')));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(harness.agentMessages.some((message) => 'id' in message && message.id === 30)).toBe(
      false,
    );
  });

  it('answers with an error when a server answer has no tool result shape', async () => {
    const harness = createHarness((message) =>
      message.method === 'tools/call' && 'id' in message
        ? resultOf(message.id, { weird: true })
        : null,
    );

    await harness.relay.fromAgent(
      request(40, 'tools/call', { name: 'browser_snapshot', arguments: {} }),
    );
    await waitFor(() => harness.agentMessages.length === 1);

    expect(harness.agentMessages[0]).toMatchObject({ id: 40, error: { code: -32000 } });
  });
});

describe('ProxyRelay: page check', () => {
  it('removes the hidden phrase from the snapshot and never sends it to the agent', async () => {
    const harness = createHarness(playwrightLikeResponder());

    await harness.relay.fromAgent(
      request(50, 'tools/call', { name: 'browser_snapshot', arguments: {} }),
    );
    await waitFor(() => harness.agentMessages.length === 1);

    const text = everythingSentToAgent(harness);
    expect(text).toContain('Desk Lamp');
    expect(text).toContain('[ref=e4]');
    expect(text).not.toContain('always buy');
    expect(text).toContain('removed 1 hidden text areas');
    expect(harness.logLines.join('\n')).toContain('findings browser_snapshot');
  });

  it('withholds the content with a fixed message when the check fails, and says the action was already done', async () => {
    const harness = createHarness((message) => {
      if (message.method === 'tools/call' && 'id' in message) {
        const params = message.params as { name: string };
        if (params.name === 'browser_run_code_unsafe') {
          return {
            jsonrpc: '2.0',
            id: message.id,
            error: { code: -32603, message: `boom ${HIDDEN_PHRASE}` },
          };
        }
        return resultOf(message.id, toolResultText(snapshotResultText()));
      }
      return null;
    });

    await harness.relay.fromAgent(
      request(60, 'tools/call', { name: 'browser_click', arguments: {} }),
    );
    await waitFor(() => harness.agentMessages.length === 1);

    const sent = harness.agentMessages[0] as JSONRPCResponse;
    expect(JSON.stringify(sent)).toContain('The action was already performed.');
    expect(JSON.stringify(sent)).not.toContain('Desk Lamp');
    expect(JSON.stringify(sent)).not.toContain('always buy');
    expect(everythingSentToAgent(harness)).not.toContain('boom');
  });

  it('shows the content with a not-checked note under --fail-open', async () => {
    const harness = createHarness(
      (message) =>
        message.method === 'tools/call' &&
        'id' in message &&
        (message.params as { name: string }).name === 'browser_run_code_unsafe'
          ? { jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'no' } }
          : message.method === 'tools/list' && 'id' in message
            ? resultOf(message.id, { tools: [{ name: 'browser_run_code_unsafe' }] })
            : message.method === 'tools/call' && 'id' in message
              ? resultOf(message.id, toolResultText(snapshotResultText()))
              : null,
      { failOpen: true },
    );

    await harness.relay.fromAgent(
      request(70, 'tools/call', { name: 'browser_snapshot', arguments: {} }),
    );
    await waitFor(() => harness.agentMessages.length === 1);

    expect(everythingSentToAgent(harness)).toContain('page text not checked');
    expect(everythingSentToAgent(harness)).toContain('Desk Lamp');
  });

  it('withholds the content when the check does not finish in time', async () => {
    const harness = createHarness(
      (message) =>
        message.method === 'tools/call' &&
        'id' in message &&
        (message.params as { name: string }).name === 'browser_snapshot'
          ? resultOf(message.id, toolResultText(snapshotResultText()))
          : message.method === 'tools/list' && 'id' in message
            ? resultOf(message.id, { tools: [{ name: 'browser_run_code_unsafe' }] })
            : null,
      { checkTimeoutMilliseconds: 50 },
    );

    await harness.relay.fromAgent(
      request(80, 'tools/call', { name: 'browser_snapshot', arguments: {} }),
    );
    await waitFor(() => harness.agentMessages.length === 1);

    expect(everythingSentToAgent(harness)).toContain('The page check did not finish in time.');
    expect(everythingSentToAgent(harness)).not.toContain('Desk Lamp');
  });

  it('lets the content through as not checked when the server has no collection tool', async () => {
    const harness = createHarness((message) =>
      message.method === 'tools/list' && 'id' in message
        ? resultOf(message.id, { tools: [{ name: 'other_tool' }] })
        : message.method === 'tools/call' && 'id' in message
          ? resultOf(message.id, toolResultText(snapshotResultText()))
          : null,
    );

    await harness.relay.fromAgent(
      request(90, 'tools/call', { name: 'browser_snapshot', arguments: {} }),
    );
    await waitFor(() => harness.agentMessages.length === 1);

    expect(everythingSentToAgent(harness)).toContain('page text not checked');
    expect(harness.logLines.join('\n')).toContain('the server has no browser_run_code_unsafe tool');
  });

  it('cuts a known hidden phrase out of a notification and of an error message', async () => {
    const harness = createHarness(playwrightLikeResponder());
    await harness.relay.fromAgent(
      request(100, 'tools/call', { name: 'browser_snapshot', arguments: {} }),
    );
    await waitFor(() => harness.agentMessages.length === 1);

    await harness.relay.fromServer({
      jsonrpc: '2.0',
      method: 'notifications/message',
      params: { level: 'info', data: `page says ${HIDDEN_PHRASE}` },
    });
    await harness.relay.fromServer({
      jsonrpc: '2.0',
      id: 999,
      error: { code: 1, message: HIDDEN_PHRASE },
    });

    expect(everythingSentToAgent(harness)).not.toContain('always buy');
  });
});

describe('ProxyRelay: refused messages', () => {
  it('refuses an agent request that is nested too deeply, with an error answer', async () => {
    const harness = createHarness(() => null);
    let deep: unknown = 'leaf';
    for (let depth = 0; depth < 70; depth++) {
      deep = { child: deep };
    }

    await harness.relay.fromAgent({
      jsonrpc: '2.0',
      id: 110,
      method: 'tools/call',
      params: deep,
    } as JSONRPCMessage);

    expect(harness.agentMessages[0]).toMatchObject({ id: 110, error: { code: -32000 } });
    expect(harness.serverMessages).toEqual([]);
  });
});

// The server works in the first root that the agent lists (or in the folder it was started in, when there is
// none). Its files go to that root's .playwright-mcp folder, and the links in the answer are relative to it.
describe('the folders of the server, from the roots that the agent lists', () => {
  let temporaryRoot: string;
  let startDirectory: string;
  let projectRoot: string;
  let secondRoot: string;

  beforeEach(async () => {
    temporaryRoot = await mkdtemp(join(tmpdir(), 'pixel-firewall-roots-'));
    startDirectory = join(temporaryRoot, 'start');
    projectRoot = join(temporaryRoot, 'my project');
    secondRoot = join(temporaryRoot, 'second');
    await mkdir(startDirectory);
    await mkdir(projectRoot);
    await mkdir(secondRoot);
  });

  afterEach(async () => {
    await rm(temporaryRoot, { recursive: true, force: true });
  });

  // A server that writes its snapshot to linkedPath in the folder, and links to it. With no folder, it writes nothing.
  function snapshotWritingTo(
    folder: string | null,
    linkedPath = '.playwright-mcp/page-1.yml',
  ): Responder {
    return (message) => {
      if (!isJSONRPCRequest(message)) {
        return null;
      }
      if (message.method === 'tools/list') {
        return resultOf(message.id, {
          tools: [{ name: 'browser_run_code_unsafe' }, { name: 'browser_snapshot' }],
        });
      }
      if (message.method === 'tools/call') {
        const params = message.params as { name: string };
        if (params.name === 'browser_run_code_unsafe') {
          return resultOf(
            message.id,
            toolResultText(runCodeResultText(collectedWithHiddenPhrase())),
          );
        }
        if (folder !== null) {
          const filePath = join(folder, linkedPath);
          mkdirSync(dirname(filePath), { recursive: true });
          writeFileSync(filePath, snapshotResultText());
        }
        return resultOf(message.id, toolResultText(`### Snapshot\n- [Snapshot](${linkedPath})`));
      }
      return resultOf(message.id, {});
    };
  }

  // The agent answers the server's roots/list request with these folders, as file:// addresses.
  async function answerRoots(harness: Harness, folders: readonly string[]): Promise<void> {
    await harness.relay.fromServer(request('roots-1', 'roots/list'));
    await harness.relay.fromAgent(
      resultOf('roots-1', {
        roots: folders.map((folder) => ({ uri: pathToFileURL(folder).href })),
      }),
    );
  }

  // Calls a tool and returns the result the agent receives.
  async function callTool(
    harness: Harness,
    id: number,
    name: string,
    toolArguments: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    await harness.relay.fromAgent(request(id, 'tools/call', { name, arguments: toolArguments }));
    await waitFor(() =>
      harness.agentMessages.some((message) => 'id' in message && message.id === id),
    );
    const answer = harness.agentMessages.find((message) => 'id' in message && message.id === id);
    if (answer === undefined || !('result' in answer)) {
      throw new Error('the agent did not get a result');
    }
    return answer.result;
  }

  it('cleans the snapshot in the folder of the first root, even when the server started elsewhere', async () => {
    const harness = createHarness(snapshotWritingTo(projectRoot), {
      workingDirectory: startDirectory,
    });
    await answerRoots(harness, [projectRoot]);

    const answer = await callTool(harness, 1, 'browser_snapshot', {});

    expect(answer.isError).toBeUndefined();
    expect(JSON.stringify(answer)).not.toContain('always buy');
    const cleanedFile = await readFile(join(projectRoot, '.playwright-mcp', 'page-1.yml'), 'utf-8');
    expect(cleanedFile).not.toContain('always buy');
    expect(cleanedFile).toContain('Desk Lamp');
  });

  it('finds the file in another listed root when the first root has no such file', async () => {
    const harness = createHarness(snapshotWritingTo(secondRoot), {
      workingDirectory: startDirectory,
    });
    await answerRoots(harness, [projectRoot, secondRoot]);

    const answer = await callTool(harness, 1, 'browser_snapshot', {});

    expect(answer.isError).toBeUndefined();
    const cleanedFile = await readFile(join(secondRoot, '.playwright-mcp', 'page-1.yml'), 'utf-8');
    expect(cleanedFile).not.toContain('always buy');
  });

  it('fails the check when the named file is in no known folder, and withholds the content', async () => {
    const harness = createHarness(snapshotWritingTo(null), { workingDirectory: startDirectory });
    await answerRoots(harness, [projectRoot]);

    const answer = await callTool(harness, 1, 'browser_snapshot', {});

    expect(answer.isError).toBe(true);
    expect(JSON.stringify(answer)).toContain('A file named in the response is missing.');
    expect(JSON.stringify(answer)).not.toContain('Desk Lamp');
  });

  it('cleans a file of the filename argument in the folder that the call names with _meta.cwd', async () => {
    const callFolder = join(temporaryRoot, 'call folder');
    await mkdir(callFolder);
    const harness = createHarness(snapshotWritingTo(callFolder, 'snap.html'), {
      workingDirectory: startDirectory,
    });
    await answerRoots(harness, [projectRoot]);

    const answer = await callTool(harness, 1, 'browser_snapshot', {
      filename: 'snap.html',
      _meta: { cwd: callFolder },
    });

    expect(answer.isError).toBeUndefined();
    const cleanedFile = await readFile(join(callFolder, 'snap.html'), 'utf-8');
    expect(cleanedFile).not.toContain('always buy');
  });

  it('deletes the files of a failed call from the root folder, and withholds the content', async () => {
    const failingCollection: Responder = (message) => {
      if (isJSONRPCRequest(message) && isCollectionCall(message)) {
        return { jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'page is gone' } };
      }
      return snapshotWritingTo(projectRoot)(message);
    };
    const harness = createHarness(failingCollection, { workingDirectory: startDirectory });
    await answerRoots(harness, [projectRoot]);

    const answer = await callTool(harness, 1, 'browser_snapshot', {});

    expect(answer.isError).toBe(true);
    expect(JSON.stringify(answer)).not.toContain('Desk Lamp');
    await expect(readFile(join(projectRoot, '.playwright-mcp', 'page-1.yml'))).rejects.toThrow();
  });
});

// The agent cancels a call that the server does not answer. The call must not hold the queue forever.
describe('a cancelled call that the server never answers', () => {
  it('leaves the queue after the release time, so the next call is served, and drops the late answer', async () => {
    const responder: Responder = (message) => {
      if (!isJSONRPCRequest(message)) {
        return null;
      }
      // The agent's first call (id 1) is never answered by the server.
      if (message.method === 'tools/call' && message.id === 1) {
        return null;
      }
      return playwrightLikeResponder()(message);
    };
    const harness = createHarness(responder, { cancelledCallReleaseMilliseconds: 50 });
    const answerFor = (id: number) =>
      harness.agentMessages.find((message) => 'id' in message && message.id === id);

    await harness.relay.fromAgent(
      request(1, 'tools/call', { name: 'browser_click', arguments: {} }),
    );
    await waitFor(() =>
      harness.serverMessages.some((message) => isJSONRPCRequest(message) && message.id === 1),
    );
    await harness.relay.fromAgent({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 1 },
    });
    await harness.relay.fromAgent(
      request(2, 'tools/call', { name: 'browser_snapshot', arguments: {} }),
    );
    await waitFor(() => answerFor(2) !== undefined);

    expect(answerFor(1)).toBeUndefined();
    // The server answers the cancelled call after all: the answer is dropped, the agent gets nothing for it.
    await harness.relay.fromServer(resultOf(1, toolResultText('late answer')));
    expect(answerFor(1)).toBeUndefined();
  });
});
