import type { Readable, Writable } from 'node:stream';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { JSONRPCMessage } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import type { PolicyMode } from '../core/policy.js';
import { EXIT_CODE_ERROR } from '../report/report.js';
import { createProxyLog, type TextSink } from './log.js';
import { CANCELLED_CALL_RELEASE_MILLISECONDS, ProxyRelay } from './relay.js';

// The largest message in either direction. A bigger message makes the SDK close the connection.
export const MAXIMUM_MESSAGE_BYTES = 64 * 1024 * 1024;

export interface ProxyOptions {
  readonly serverCommand: string;
  readonly serverArguments: readonly string[];
  readonly mode: PolicyMode;
  readonly failOpen: boolean;
  readonly logPath: string | undefined;
  readonly checkTimeoutMilliseconds: number;
  readonly workingDirectory: string;
}

export interface ProxyStreams {
  // The agent's side of the connection: the proxy reads requests here and writes answers to stdout.
  readonly stdin: Readable;
  readonly stdout: Writable;
  readonly stderr: TextSink;
}

// Starts the real server, connects the agent and relays until one side stops. Returns the exit code.
// The server is started first, so a server that cannot start is reported before the agent connects.
export async function runProxy(options: ProxyOptions, streams: ProxyStreams): Promise<number> {
  const log = createProxyLog(options.logPath, streams.stderr);
  const serverTransport = new StdioClientTransport({
    command: options.serverCommand,
    args: [...options.serverArguments],
    cwd: options.workingDirectory,
    stderr: 'inherit',
    maxBufferSize: MAXIMUM_MESSAGE_BYTES,
  });
  const agentTransport = new StdioServerTransport(streams.stdin, streams.stdout, {
    maxBufferSize: MAXIMUM_MESSAGE_BYTES,
  });
  const relay = new ProxyRelay(
    {
      mode: options.mode,
      failOpen: options.failOpen,
      checkTimeoutMilliseconds: options.checkTimeoutMilliseconds,
      cancelledCallReleaseMilliseconds: CANCELLED_CALL_RELEASE_MILLISECONDS,
      workingDirectory: options.workingDirectory,
      serverArguments: options.serverArguments,
    },
    {
      toAgent: (message: JSONRPCMessage) => agentTransport.send(message),
      toServer: (message: JSONRPCMessage) => serverTransport.send(message),
      log,
    },
  );

  return new Promise<number>((resolve) => {
    let exitCode: number | null = null;

    // Stops the proxy once. The first reason wins, so the closing of one side does not report a second error.
    const finish = (code: number, reason: string): void => {
      if (exitCode !== null) {
        return;
      }
      exitCode = code;
      log.message(reason);
      process.off('SIGINT', stopOnSigint);
      process.off('SIGTERM', stopOnSigterm);
      void closeEverything().then(() => resolve(code));
    };
    const stopOnSigint = (): void => {
      finish(0, 'stopped by SIGINT.');
    };
    const stopOnSigterm = (): void => {
      finish(0, 'stopped by SIGTERM.');
    };

    const closeEverything = async (): Promise<void> => {
      const results = await Promise.allSettled([
        serverTransport.close(),
        agentTransport.close(),
        relay.close(),
      ]);
      for (const result of results) {
        if (result.status === 'rejected') {
          log.message(`closing failed: ${String(result.reason)}`);
        }
      }
    };

    const reportRelayError = (error: unknown): void => {
      log.message(`a message could not be relayed: ${String(error)}`);
    };

    agentTransport.onmessage = (message) => {
      relay.fromAgent(message).catch(reportRelayError);
    };
    agentTransport.onerror = (error) => {
      log.message(`agent connection: ${error.message}`);
    };
    agentTransport.onclose = () => {
      finish(0, 'the agent closed the connection.');
    };

    serverTransport.onmessage = (message) => {
      relay.fromServer(message).catch(reportRelayError);
    };
    serverTransport.onerror = (error) => {
      log.message(`server connection: ${error.message}`);
    };
    serverTransport.onclose = () => {
      finish(EXIT_CODE_ERROR, 'the MCP server stopped.');
    };

    process.on('SIGINT', stopOnSigint);
    process.on('SIGTERM', stopOnSigterm);

    serverTransport
      .start()
      .then(() => agentTransport.start())
      .catch((error: unknown) => {
        finish(EXIT_CODE_ERROR, `could not start the MCP server: ${String(error)}`);
      });
  });
}
