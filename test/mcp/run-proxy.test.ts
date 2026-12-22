import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { ProxyOptions, ProxyStreams } from '../../src/mcp/run-proxy.js';
import { runProxy } from '../../src/mcp/run-proxy.js';

const execFileAsync = promisify(execFile);
const FAKE_SERVER = new URL('./fixtures/fake-server.mjs', import.meta.url).pathname;

interface Session {
  readonly streams: ProxyStreams;
  readonly agentInput: PassThrough;
  readonly agentOutput: () => string;
  readonly errors: () => string;
}

// The agent's side is two pipes: the test writes requests to agentInput and reads answers from agentOutput.
function createSession(): Session {
  const agentInput = new PassThrough();
  const agentOutput = new PassThrough();
  let output = '';
  let errors = '';
  agentOutput.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf-8');
  });
  return {
    agentInput,
    agentOutput: () => output,
    errors: () => errors,
    streams: {
      stdin: agentInput,
      stdout: agentOutput,
      stderr: {
        write: (text: string) => {
          errors += text;
          return true;
        },
      },
    },
  };
}

function optionsFor(serverArguments: string[], serverCommand = process.execPath): ProxyOptions {
  return {
    serverCommand,
    serverArguments,
    mode: 'balanced',
    failOpen: false,
    logPath: undefined,
    checkTimeoutMilliseconds: 5000,
    workingDirectory: process.cwd(),
  };
}

async function waitUntil(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('the condition did not become true in time');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// True when a process with this marker in its command line is still running.
async function isRunning(marker: string): Promise<boolean> {
  try {
    await execFileAsync('pgrep', ['-f', marker]);
    return true;
  } catch {
    // pgrep exits with 1 when no process matches.
    return false;
  }
}

describe('runProxy', () => {
  it('relays a request to the server and the answer back, and stops when the agent closes the connection', async () => {
    const session = createSession();
    const marker = randomUUID();
    const running = runProxy(optionsFor([FAKE_SERVER, marker]), session.streams);

    session.agentInput.write('{"jsonrpc":"2.0","id":1,"method":"ping","params":{}}\n');
    await waitUntil(() => session.agentOutput().includes('"echoed":"ping"'));
    session.agentInput.end();

    expect(await running).toBe(0);
    expect(session.agentOutput()).toContain('"id":1');
    expect(await isRunning(marker)).toBe(false);
  });

  it('stops with exit code 2 and closes the agent when the server crashes', async () => {
    const session = createSession();
    const running = runProxy(optionsFor([FAKE_SERVER, randomUUID()]), session.streams);

    session.agentInput.write('{"jsonrpc":"2.0","id":2,"method":"crash","params":{}}\n');

    expect(await running).toBe(2);
    expect(session.errors()).toContain('the MCP server stopped.');
  });

  it('stops on SIGINT with exit code 0 and leaves no server process', async () => {
    const session = createSession();
    const marker = randomUUID();
    const running = runProxy(optionsFor([FAKE_SERVER, marker]), session.streams);
    session.agentInput.write('{"jsonrpc":"2.0","id":3,"method":"ping","params":{}}\n');
    await waitUntil(() => session.agentOutput().includes('"echoed":"ping"'));

    process.emit('SIGINT');

    expect(await running).toBe(0);
    expect(session.errors()).toContain('stopped by SIGINT.');
    expect(await isRunning(marker)).toBe(false);
  });

  it('stops on SIGTERM with exit code 0 and leaves no server process', async () => {
    const session = createSession();
    const marker = randomUUID();
    const running = runProxy(optionsFor([FAKE_SERVER, marker]), session.streams);
    session.agentInput.write('{"jsonrpc":"2.0","id":3,"method":"ping","params":{}}\n');
    await waitUntil(() => session.agentOutput().includes('"echoed":"ping"'));

    process.emit('SIGTERM');

    expect(await running).toBe(0);
    expect(session.errors()).toContain('stopped by SIGTERM.');
    expect(await isRunning(marker)).toBe(false);
  });

  it('reports a server that cannot start and exits with code 2', async () => {
    const session = createSession();

    const exitCode = await runProxy(
      optionsFor([], 'pixel-firewall-no-such-server-command'),
      session.streams,
    );

    expect(exitCode).toBe(2);
    expect(session.errors()).toContain('could not start the MCP server');
  });
});
