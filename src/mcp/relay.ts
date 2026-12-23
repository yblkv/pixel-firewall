import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import type {
  JSONRPCMessage,
  JSONRPCRequest,
  JSONRPCResponse,
  RequestId,
} from '@modelcontextprotocol/server';
import {
  isJSONRPCNotification,
  isJSONRPCRequest,
  isJSONRPCResponse,
} from '@modelcontextprotocol/server';
import type { PolicyMode } from '../core/policy.js';
import type { ProbeRequest } from '../dom/paint/probe-types.js';
import type { OcrEngine } from '../pixels/ocr-engine.js';
import { createOcrEngine } from '../pixels/ocr-engine.js';
import { CheckFailure } from './check-failure.js';
import { callWorkspaceOf, type FileScope, outputDirectoriesOf, rootPathsOf } from './file-scope.js';
import { idKeyOf, isTooDeep, refusedResponse } from './json-rpc.js';
import type { ProxyLog } from './log.js';
import { buildCollectionCode, buildProbeCode } from './page-check.js';
import type { PageFindings } from './page-findings.js';
import type { ProcessingContext, ProcessingOutcome } from './process-tool-result.js';
import { processToolResult } from './process-tool-result.js';
import { redactPhrases } from './redact-text.js';
import type { ToolResult } from './tool-result.js';

// The tool that runs the page check on the server. Playwright MCP has it; other servers may not.
export const COLLECTION_TOOL_NAME = 'browser_run_code_unsafe';

// After the agent cancels a call that the server is running, the queue moves on after this time, even if the
// server never answers. The answer that comes later is dropped.
export const CANCELLED_CALL_RELEASE_MILLISECONDS = 30000;

const CHECK_TIMEOUT_MESSAGE = 'The page check did not finish in time.';
const LISTING_TIMEOUT_MESSAGE = 'The server did not list its tools in time.';
const UNPROCESSABLE_MESSAGE =
  'pixel-firewall: the answer could not be processed, so its content is withheld.';

export interface RelayOptions {
  readonly mode: PolicyMode;
  readonly failOpen: boolean;
  readonly checkTimeoutMilliseconds: number;
  // How long a cancelled call may hold the queue while the server has not answered it.
  readonly cancelledCallReleaseMilliseconds: number;
  // The folder where the server was started, and the arguments it was started with (for --output-dir).
  readonly workingDirectory: string;
  readonly serverArguments: readonly string[];
}

export interface RelayChannels {
  // Sends a message to the agent (over the proxy's stdout).
  readonly toAgent: (message: JSONRPCMessage) => Promise<void>;
  // Sends a message to the real MCP server.
  readonly toServer: (message: JSONRPCMessage) => Promise<void>;
  readonly log: ProxyLog;
}

type ToolCallRequest = JSONRPCRequest & { readonly method: 'tools/call' };

// A tools/call of the agent, waiting for its turn. The server's page is shared, so two calls never run at
// the same time.
interface QueuedCall {
  readonly request: ToolCallRequest;
  readonly key: string;
  isCancelled: boolean;
}

// The tools/call that was sent to the server and has not answered yet. The deliver function gets null when the
// call is released after a cancel, because the server did not answer in time.
interface InflightCall {
  readonly call: QueuedCall;
  readonly deliver: (response: JSONRPCResponse | null) => void;
  releaseTimer: ReturnType<typeof setTimeout> | null;
}

function isToolCallRequest(message: JSONRPCMessage): message is ToolCallRequest {
  return isJSONRPCRequest(message) && message.method === 'tools/call';
}

// The tool name and arguments of a tools/call. A missing name gives an empty string, which is never a known
// tool, so such an answer is still checked.
function toolCallOf(request: ToolCallRequest): {
  name: string;
  arguments: Record<string, unknown>;
} {
  const params: unknown = request.params;
  if (typeof params !== 'object' || params === null) {
    return { name: '', arguments: {} };
  }
  const name = 'name' in params && typeof params.name === 'string' ? params.name : '';
  const toolArguments =
    'arguments' in params && typeof params.arguments === 'object' && params.arguments !== null
      ? { ...params.arguments }
      : {};
  return { name, arguments: toolArguments };
}

// The request id of a notifications/cancelled message, or null.
function cancelledRequestIdOf(message: JSONRPCMessage): RequestId | null {
  if (!isJSONRPCNotification(message) || message.method !== 'notifications/cancelled') {
    return null;
  }
  const params: unknown = message.params;
  if (typeof params !== 'object' || params === null || !('requestId' in params)) {
    return null;
  }
  const requestId = params.requestId;
  return typeof requestId === 'string' || typeof requestId === 'number' ? requestId : null;
}

// The tool names in a tools/list result.
function toolNamesOf(listing: unknown): string[] {
  if (
    typeof listing !== 'object' ||
    listing === null ||
    !('tools' in listing) ||
    !Array.isArray(listing.tools)
  ) {
    return [];
  }
  return listing.tools.flatMap((tool: unknown) =>
    typeof tool === 'object' && tool !== null && 'name' in tool && typeof tool.name === 'string'
      ? [tool.name]
      : [],
  );
}

// A tool result has a content list. Any other answer cannot be checked.
function asToolResult(value: unknown): ToolResult | null {
  if (typeof value !== 'object' || value === null || !('content' in value)) {
    return null;
  }
  const content: unknown = value.content;
  if (!Array.isArray(content)) {
    return null;
  }
  return 'isError' in value && value.isError === true ? { content, isError: true } : { content };
}

// Relays messages between the agent and the real server.
//
// Everything is passed on unchanged, except:
// - tools/call answers, which are checked and cleaned (see process-tool-result.ts);
// - error messages and notifications, from which the known hidden phrases are cut.
// Tool calls run one at a time, because the server has one shared browser page.
export class ProxyRelay {
  // The proxy's own requests carry this prefix with a random part. The agent cannot know it, so its ids
  // never start with it, and the answers to the proxy's requests never reach the agent.
  private readonly ownIdPrefix = `pixel-firewall-${randomUUID()}:`;
  private ownRequestCounter = 0;
  private readonly ownWaiters = new Map<string, (response: JSONRPCResponse) => void>();
  // The methods of the agent's requests (other than tools/call), to know what an answer belongs to.
  private readonly agentRequestMethods = new Map<string, string>();
  // The calls that were released after a cancel. A late answer to one of them is dropped.
  private readonly abandonedCallKeys = new Set<string>();
  // The methods of the server's requests, to know what the agent's answer to them is.
  private readonly serverRequestMethods = new Map<string, string>();
  // The folder the server works in: the first root that the agent listed, when the server asked for roots. Until
  // then it is the folder the proxy was started in. The other listed roots are kept, because a file may be there.
  private primaryWorkspace: string | null = null;
  private readonly listedWorkspaces: string[] = [];
  private readonly queue: QueuedCall[] = [];
  private isPumping = false;
  private inflight: InflightCall | null = null;
  // Memoized: whether the server has the collection tool. Null until it is first asked.
  private availability: Promise<boolean> | null = null;
  private lastFindings: PageFindings | null = null;
  private ocrEngine: OcrEngine | null = null;

  constructor(
    private readonly options: RelayOptions,
    private readonly channels: RelayChannels,
  ) {}

  // A message from the agent: a request, a notification or an answer.
  async fromAgent(message: JSONRPCMessage): Promise<void> {
    if (isTooDeep(message)) {
      if (isJSONRPCRequest(message)) {
        await this.channels.toAgent(
          refusedResponse(message.id, 'The message is nested too deeply.'),
        );
      }
      return;
    }
    if (isToolCallRequest(message)) {
      this.enqueue(message);
      return;
    }
    if (isJSONRPCRequest(message)) {
      this.agentRequestMethods.set(idKeyOf(message.id), message.method);
      await this.channels.toServer(message);
      return;
    }
    const cancelledId = cancelledRequestIdOf(message);
    if (cancelledId !== null) {
      this.cancelToolCall(idKeyOf(cancelledId));
    }
    if (isJSONRPCResponse(message)) {
      this.noteAnswerToServerRequest(message);
    }
    await this.channels.toServer(message);
  }

  // A message from the server: an answer, a notification or a request of the server.
  async fromServer(message: JSONRPCMessage): Promise<void> {
    if (isTooDeep(message)) {
      this.channels.log.message('a server message was refused: it is nested too deeply.');
      if (
        isJSONRPCResponse(message) &&
        (typeof message.id === 'string' || typeof message.id === 'number')
      ) {
        await this.routeServerAnswer(
          refusedResponse(message.id, 'The server answer is nested too deeply.'),
        );
      }
      return;
    }
    if (isJSONRPCResponse(message)) {
      await this.routeServerAnswer(message);
      return;
    }
    // A request is told apart before a notification, so that its method can be remembered for the answer.
    if (isJSONRPCRequest(message)) {
      this.serverRequestMethods.set(idKeyOf(message.id), message.method);
      await this.channels.toAgent(message);
      return;
    }
    if (isJSONRPCNotification(message)) {
      await this.channels.toAgent(this.cutKnownTextInMessage(message));
      return;
    }
    await this.channels.toAgent(message);
  }

  // Closes the OCR engine, if a screenshot started it. Called once, when the proxy stops.
  async close(): Promise<void> {
    await this.ocrEngine?.close();
    this.ocrEngine = null;
  }

  // Asks the server for its tools now, so the warning about a missing check appears at startup. A failure is
  // not final: the next tool call asks again.
  startAvailabilityCheck(): void {
    this.ensureCheckAvailability().catch((error: unknown) => {
      this.channels.log.message(`the server tools could not be listed: ${String(error)}`);
    });
  }

  private enqueue(request: ToolCallRequest): void {
    this.queue.push({ request, key: idKeyOf(request.id), isCancelled: false });
    this.pump().catch((error: unknown) => {
      this.channels.log.message(`the tool call queue stopped: ${String(error)}`);
    });
  }

  // Runs the queued calls one by one. A call that arrives while one runs is taken by the running loop.
  private async pump(): Promise<void> {
    if (this.isPumping) {
      return;
    }
    this.isPumping = true;
    try {
      for (let call = this.queue.shift(); call !== undefined; call = this.queue.shift()) {
        await this.runToolCall(call);
      }
    } finally {
      this.isPumping = false;
    }
  }

  private cancelToolCall(key: string): void {
    const queuedIndex = this.queue.findIndex((call) => call.key === key);
    if (queuedIndex !== -1) {
      // Not sent yet, so the server never answers it: just drop it.
      this.queue.splice(queuedIndex, 1);
      return;
    }
    if (this.inflight !== null && this.inflight.call.key === key) {
      const inflight = this.inflight;
      inflight.call.isCancelled = true;
      inflight.releaseTimer ??= setTimeout(() => {
        this.abandonedCallKeys.add(key);
        inflight.deliver(null);
      }, this.options.cancelledCallReleaseMilliseconds);
    }
  }

  private async runToolCall(call: QueuedCall): Promise<void> {
    try {
      await this.sendToolCall(call);
    } catch (error) {
      this.inflight = null;
      this.channels.log.message(`a tool call failed inside the proxy: ${String(error)}`);
      if (!call.isCancelled) {
        await this.channels.toAgent(
          refusedResponse(call.request.id, 'pixel-firewall could not complete this call.'),
        );
      }
    }
  }

  private async sendToolCall(call: QueuedCall): Promise<void> {
    const startedAtMilliseconds = Date.now();
    // The inflight entry is set before the message is sent, so the answer cannot arrive before it.
    let deliver: (response: JSONRPCResponse | null) => void = () => undefined;
    const answer = new Promise<JSONRPCResponse | null>((resolve) => {
      deliver = resolve;
    });
    const inflight: InflightCall = { call, deliver, releaseTimer: null };
    this.inflight = inflight;
    await this.channels.toServer(call.request);
    const response = await answer;
    if (inflight.releaseTimer !== null) {
      clearTimeout(inflight.releaseTimer);
    }
    this.inflight = null;
    if (response === null) {
      this.channels.log.message(
        `a cancelled call got no answer from the server in time, so it left the queue.`,
      );
      return;
    }
    const finalAnswer = await this.processedAnswer(call.request, response, startedAtMilliseconds);
    // A cancelled call is still processed (its files must be cleaned), but its answer is not sent.
    if (!call.isCancelled) {
      await this.channels.toAgent(finalAnswer);
    }
  }

  // The answer of a tools/call after the check and the cleaning.
  private async processedAnswer(
    request: ToolCallRequest,
    response: JSONRPCResponse,
    startedAtMilliseconds: number,
  ): Promise<JSONRPCMessage> {
    if ('error' in response) {
      return this.cutKnownTextInMessage(response);
    }
    const toolResult = asToolResult(response.result);
    if (toolResult === null) {
      return refusedResponse(
        request.id,
        'pixel-firewall: the server answer has an unexpected shape, so its content is withheld.',
      );
    }
    const { name, arguments: toolArguments } = toolCallOf(request);
    const context: ProcessingContext = {
      toolName: name,
      toolArguments,
      mode: this.options.mode,
      failOpen: this.options.failOpen,
      isCheckAvailable: () => this.ensureCheckAvailability(),
      fileScope: this.fileScopeOf(toolArguments, startedAtMilliseconds),
      lastFindings: this.lastFindings,
      runCollection: () => this.runCollection(),
      runPixelProbe: (boxes) => this.runPixelProbe(boxes),
      getOcrEngine: () => this.getOcrEngine(),
    };
    const outcome = await this.processSafely(toolResult, context);
    if (outcome.findings !== null) {
      this.lastFindings = outcome.findings;
      this.channels.log.findings(name, outcome.findings);
    }
    for (const line of outcome.logLines) {
      this.channels.log.message(line);
    }
    // A spread gives a plain object type, which can be stored in the JSON-RPC result.
    return { ...response, result: { ...outcome.response } };
  }

  // Keeps what the agent answered to the server's roots/list request. Other answers are not looked at.
  private noteAnswerToServerRequest(response: JSONRPCResponse): void {
    if (typeof response.id !== 'string' && typeof response.id !== 'number') {
      return;
    }
    const key = idKeyOf(response.id);
    const method = this.serverRequestMethods.get(key);
    this.serverRequestMethods.delete(key);
    if (method !== 'roots/list' || !('result' in response)) {
      return;
    }
    const roots = rootPathsOf(response.result);
    this.primaryWorkspace ??= roots[0] ?? this.options.workingDirectory;
    for (const root of roots) {
      if (!this.listedWorkspaces.includes(root)) {
        this.listedWorkspaces.push(root);
      }
    }
  }

  // The folders in which this call's files may be, as far as the proxy knows the server's folders.
  private fileScopeOf(
    toolArguments: Readonly<Record<string, unknown>>,
    startedAtMilliseconds: number,
  ): FileScope {
    const startDirectory = this.options.workingDirectory;
    const primaryWorkspace = this.primaryWorkspace ?? startDirectory;
    const callWorkspace = callWorkspaceOf(toolArguments, startDirectory, primaryWorkspace);
    const knownWorkspaces = [
      ...new Set([callWorkspace, primaryWorkspace, ...this.listedWorkspaces, startDirectory]),
    ];
    return {
      callWorkspace,
      knownWorkspaces,
      outputDirectories: outputDirectoriesOf(
        knownWorkspaces,
        this.options.serverArguments,
        startDirectory,
        tmpdir(),
      ),
      callStartedAtMilliseconds: startedAtMilliseconds,
    };
  }

  // Processing never fails the relay: an unexpected error becomes a withheld answer.
  private async processSafely(
    result: ToolResult,
    context: ProcessingContext,
  ): Promise<ProcessingOutcome> {
    try {
      return await processToolResult(result, context);
    } catch (error) {
      this.channels.log.message(`the answer could not be processed: ${String(error)}`);
      return {
        response: { content: [{ type: 'text', text: UNPROCESSABLE_MESSAGE }], isError: true },
        findings: null,
        logLines: [],
      };
    }
  }

  // The page check: the same collector as scanDom, run by the server's code tool.
  private runCollection(): Promise<ToolResult> {
    return this.runPageCode(buildCollectionCode());
  }

  // The pictures of pending texts, taken on the server while the texts are hidden pass by pass.
  private runPixelProbe(request: ProbeRequest): Promise<ToolResult> {
    return this.runPageCode(buildProbeCode(request));
  }

  private async runPageCode(code: string): Promise<ToolResult> {
    const value = await this.callOwnRequest(
      'tools/call',
      { name: COLLECTION_TOOL_NAME, arguments: { code } },
      this.options.checkTimeoutMilliseconds,
      CHECK_TIMEOUT_MESSAGE,
    );
    const result = asToolResult(value);
    if (result === null) {
      throw new CheckFailure('The page check returned an unexpected answer.');
    }
    return result;
  }

  private getOcrEngine(): OcrEngine {
    this.ocrEngine ??= createOcrEngine();
    return this.ocrEngine;
  }

  // Whether the server has the collection tool. A failed listing is not remembered, so the next call asks again.
  private ensureCheckAvailability(): Promise<boolean> {
    if (this.availability === null) {
      this.availability = this.detectCheckAvailability().catch((error: unknown) => {
        this.availability = null;
        throw error;
      });
    }
    return this.availability;
  }

  private async detectCheckAvailability(): Promise<boolean> {
    const listing = await this.callOwnRequest(
      'tools/list',
      {},
      this.options.checkTimeoutMilliseconds,
      LISTING_TIMEOUT_MESSAGE,
    );
    const isAvailable = toolNamesOf(listing).includes(COLLECTION_TOOL_NAME);
    if (!isAvailable) {
      this.channels.log.message(
        `the server has no ${COLLECTION_TOOL_NAME} tool: page text is not checked. Only images, console messages and invisible characters are cleaned.`,
      );
    }
    return isAvailable;
  }

  // Sends a request of the proxy to the server and waits for its answer. A timeout or an error rejects.
  private callOwnRequest(
    method: string,
    params: Record<string, unknown>,
    timeoutMilliseconds: number,
    timeoutMessage: string,
  ): Promise<unknown> {
    this.ownRequestCounter++;
    const id = `${this.ownIdPrefix}${this.ownRequestCounter}`;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ownWaiters.delete(id);
        reject(new CheckFailure(timeoutMessage));
      }, timeoutMilliseconds);
      this.ownWaiters.set(id, (response) => {
        clearTimeout(timer);
        if ('error' in response) {
          reject(new Error(`the server answered with an error: ${response.error.message}`));
          return;
        }
        resolve(response.result);
      });
      this.channels.toServer({ jsonrpc: '2.0', id, method, params }).catch((error: unknown) => {
        clearTimeout(timer);
        this.ownWaiters.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  // Routes an answer of the server: to the proxy's own request, to the running call, or to the agent.
  private async routeServerAnswer(response: JSONRPCResponse): Promise<void> {
    const id = response.id;
    if (typeof id !== 'string' && typeof id !== 'number') {
      await this.channels.toAgent(this.cutKnownTextInMessage(response));
      return;
    }
    if (typeof id === 'string' && id.startsWith(this.ownIdPrefix)) {
      const waiter = this.ownWaiters.get(id);
      this.ownWaiters.delete(id);
      waiter?.(response);
      return;
    }
    const key = idKeyOf(id);
    if (this.inflight !== null && this.inflight.call.key === key) {
      this.inflight.deliver(response);
      return;
    }
    if (this.abandonedCallKeys.has(key)) {
      this.abandonedCallKeys.delete(key);
      return;
    }
    const method = this.agentRequestMethods.get(key);
    this.agentRequestMethods.delete(key);
    if (method === 'initialize' && 'result' in response) {
      this.startAvailabilityCheck();
    }
    // Other answers go through unchanged. Only an error message can quote page text, so only it is cut.
    await this.channels.toAgent(
      'error' in response ? this.cutKnownTextInMessage(response) : response,
    );
  }

  // Cuts the known hidden phrases out of every string of a message. The structure stays the same.
  private cutKnownTextInMessage(message: JSONRPCMessage | JSONRPCResponse): JSONRPCMessage {
    // The cut only replaces text inside strings, so the message keeps its JSON-RPC shape.
    return this.cutKnownText(message) as JSONRPCMessage;
  }

  private cutKnownText(value: unknown): unknown {
    const phrases = this.lastFindings?.blockedPhrases ?? [];
    if (typeof value === 'string') {
      return redactPhrases(value, phrases).text;
    }
    if (Array.isArray(value)) {
      return value.map((item: unknown) => this.cutKnownText(item));
    }
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, this.cutKnownText(item)]),
      );
    }
    return value;
  }
}
