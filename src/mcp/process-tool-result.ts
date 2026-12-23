import { resolve } from 'node:path';
import type { PolicyMode } from '../core/policy.js';
import type { ProbeRequest } from '../dom/paint/probe-types.js';
import { stripInvisibleCharacters } from '../injection/normalize.js';
import type { OcrEngine } from '../pixels/ocr-engine.js';
import { CheckFailure } from './check-failure.js';
import { type CleaningContext, cleanToolResult, type TextKind } from './clean-content.js';
import {
  cleanOwnFiles,
  discardOwnFiles,
  type FileToCheck,
  locateArgumentFile,
  locateReferencedFile,
} from './clean-files.js';
import { candidatePathsOf, serverFileReferencesIn } from './file-references.js';
import { type FileScope, INPUT_FILE_TOOL_NAMES } from './file-scope.js';
import {
  collectedFramesOf,
  isModalStateResult,
  type OpenDialog,
  openDialogsOf,
  readPageCheck,
  readPixelProbe,
} from './page-check.js';
import type { PageFindings } from './page-findings.js';
import { hasLeftoverText, redactPhrases } from './redact-text.js';
import { allText, type ToolResult, textOfPart } from './tool-result.js';

// Tools that may change the page. When their check fails, the note says the action was already done, so
// the agent does not repeat it.
const ACTION_TOOL_NAMES: ReadonlySet<string> = new Set([
  'browser_click',
  'browser_type',
  'browser_navigate',
  'browser_navigate_back',
  'browser_press_key',
  'browser_select_option',
  'browser_fill_form',
  'browser_drag',
  'browser_drop',
  'browser_file_upload',
  'browser_hover',
  'browser_tabs',
  'browser_run_code_unsafe',
  'browser_evaluate',
  'browser_handle_dialog',
]);

// Everything the response processing needs from the relay.
export interface ProcessingContext {
  readonly toolName: string;
  readonly toolArguments: Readonly<Record<string, unknown>>;
  readonly mode: PolicyMode;
  readonly failOpen: boolean;
  // False when the server has no browser_run_code_unsafe: the page text cannot be checked. Can fail, then the
  // check fails too.
  readonly isCheckAvailable: () => Promise<boolean>;
  readonly fileScope: FileScope;
  // The findings of the last successful check, used to clean a dialog message.
  readonly lastFindings: PageFindings | null;
  // Runs the collection code on the server and returns its answer.
  readonly runCollection: () => Promise<ToolResult>;
  // Takes the pictures of the texts on the server, hiding them pass by pass (see buildProbeCode).
  readonly runPixelProbe: (request: ProbeRequest) => Promise<ToolResult>;
  readonly getOcrEngine: () => OcrEngine;
}

export interface ProcessingOutcome {
  readonly response: ToolResult;
  // The findings of this check, or null when the page was not checked (then lastFindings is kept).
  readonly findings: PageFindings | null;
  // Problems that are for the person only (for the log): the files that were not ours, and the reason
  // of a failed check. Never sent to the agent.
  readonly logLines: readonly string[];
}

// Text that goes in front of the agent's answer, from the cleaning counts.
function noteText(lines: readonly string[]): { type: 'text'; text: string } {
  return { type: 'text', text: lines.join('\n') };
}

function cleaningContextOf(
  findings: PageFindings | null,
  context: ProcessingContext,
): CleaningContext {
  return { findings, mode: context.mode, getOcrEngine: context.getOcrEngine };
}

// The kind of text a named file holds: console output is checked as console text.
function textKindOf(name: string, toolName: string): TextKind {
  return toolName === 'browser_console_messages' || name.toLowerCase().endsWith('.log')
    ? 'console'
    : 'page';
}

// The files of a call: the filename the agent gave (when the server wrote it in the call workspace), and the
// files that the response links to. The links are server markup, so a page cannot add a file to this list.
async function namedFilesOf(
  result: ToolResult,
  context: ProcessingContext,
): Promise<{ argumentFiles: FileToCheck[]; referencedFiles: FileToCheck[] }> {
  const argumentFiles: FileToCheck[] = [];
  const argumentName = context.toolArguments.filename;
  if (typeof argumentName === 'string' && !INPUT_FILE_TOOL_NAMES.has(context.toolName)) {
    const path = await locateArgumentFile(argumentName, context.fileScope);
    if (path !== null) {
      argumentFiles.push({
        path,
        name: argumentName,
        textKind: textKindOf(argumentName, context.toolName),
      });
    }
  }
  const referencedFiles: FileToCheck[] = [];
  for (const reference of serverFileReferencesIn(allText(result))) {
    const path = await locateReferencedFile(reference, context.fileScope);
    referencedFiles.push({
      path,
      name: reference,
      textKind: textKindOf(reference, context.toolName),
    });
  }
  return { argumentFiles, referencedFiles };
}

// Deletes the files of a call whose content cannot be shown. The names are looked for in every known
// workspace, because the file may not have been located.
async function discardNamedFiles(result: ToolResult, context: ProcessingContext): Promise<void> {
  const scope = context.fileScope;
  const argumentName = context.toolArguments.filename;
  if (typeof argumentName === 'string' && !INPUT_FILE_TOOL_NAMES.has(context.toolName)) {
    await discardOwnFiles(
      [resolve(scope.callWorkspace, argumentName)],
      [scope.callWorkspace],
      scope.callStartedAtMilliseconds,
    );
  }
  const candidates = serverFileReferencesIn(allText(result)).flatMap((reference) =>
    candidatePathsOf(reference, scope.knownWorkspaces),
  );
  await discardOwnFiles(
    candidates,
    [...scope.outputDirectories, ...scope.knownWorkspaces],
    scope.callStartedAtMilliseconds,
  );
}

// Cleans the response and every file it names. Any failure throws, and the caller decides what to show.
async function cleanEverything(
  result: ToolResult,
  findings: PageFindings | null,
  context: ProcessingContext,
): Promise<ProcessingOutcome> {
  const kind: TextKind = context.toolName === 'browser_console_messages' ? 'console' : 'page';
  const cleaningContext = cleaningContextOf(findings, context);
  const cleaned = await cleanToolResult(result, cleaningContext, kind);
  const scope = context.fileScope;
  const { argumentFiles, referencedFiles } = await namedFilesOf(result, context);
  // A file named both by the agent and by the response is cleaned once, as the agent's file.
  const otherReferences = referencedFiles.filter(
    (file) => !argumentFiles.some((argument) => argument.path === file.path),
  );
  const argumentCleaning = await cleanOwnFiles(
    argumentFiles,
    [scope.callWorkspace],
    scope,
    cleaningContext,
  );
  const referenceCleaning = await cleanOwnFiles(
    otherReferences,
    [...scope.outputDirectories, ...scope.knownWorkspaces],
    scope,
    cleaningContext,
  );
  const fileCleanings = [argumentCleaning, referenceCleaning];
  const skippedFiles = fileCleanings.flatMap((cleaning) => cleaning.skipped);

  const removedTextCount =
    cleaned.removedTextCount +
    fileCleanings.reduce((sum, cleaning) => sum + cleaning.removedTextCount, 0);
  const removedImageAreaCount =
    cleaned.removedImageAreaCount +
    fileCleanings.reduce((sum, cleaning) => sum + cleaning.removedImageAreaCount, 0);
  const withheldFrameCount =
    cleaned.withheldFrameCount +
    fileCleanings.reduce((sum, cleaning) => sum + cleaning.withheldFrameCount, 0);
  const removedRules = new Set([
    ...cleaned.removedRules,
    ...fileCleanings.flatMap((cleaning) => cleaning.removedRules),
  ]);

  const logLines = skippedFiles.map((file) => `file not checked (${file.reason}): ${file.path}`);
  const noteLines: string[] = [];
  for (const file of skippedFiles) {
    noteLines.push(`pixel-firewall: file ${file.name} was not checked.`);
  }
  if (findings === null) {
    noteLines.push(
      context.mode === 'report'
        ? 'pixel-firewall: page text not checked (report mode: nothing was changed).'
        : 'pixel-firewall: page text not checked: only images, console messages and invisible characters were cleaned.',
    );
  } else if (context.mode === 'report') {
    noteLines.push('pixel-firewall: report mode: nothing was removed.');
  }
  const removedAreaCount = removedTextCount + removedImageAreaCount;
  if (removedAreaCount > 0) {
    noteLines.push(
      `pixel-firewall: removed ${removedAreaCount} hidden text areas (${[...removedRules].join(', ')}).`,
    );
  }
  if (withheldFrameCount > 0) {
    noteLines.push(`pixel-firewall: withheld ${withheldFrameCount} frame content (not checked).`);
  }
  if (findings !== null && findings.movingTextCount > 0) {
    noteLines.push(
      `pixel-firewall: ${findings.movingTextCount} text(s) could not be checked against the picture.`,
    );
  }
  const content =
    noteLines.length > 0
      ? [...cleaned.result.content, noteText(noteLines)]
      : cleaned.result.content;
  return {
    response: { ...cleaned.result, content },
    findings,
    logLines,
  };
}

// The answer when the check failed and the content is shown anyway (fail-open, or report mode).
async function uncheckedOutcome(
  result: ToolResult,
  context: ProcessingContext,
  logLines: readonly string[],
): Promise<ProcessingOutcome> {
  const outcome = await cleanEverything(result, null, context);
  return { ...outcome, logLines: [...outcome.logLines, ...logLines] };
}

// The answer with the known hidden phrases and invisible characters cut out. A text that still holds a known phrase
// after the cut is withheld, because the cut could not be trusted.
async function cutKnownTextOutcome(
  result: ToolResult,
  context: ProcessingContext,
): Promise<ProcessingOutcome> {
  const phrases = context.lastFindings?.blockedPhrases ?? [];
  const content: unknown[] = [];
  for (const part of result.content) {
    const textPart = textOfPart(part);
    if (textPart === null) {
      content.push(part);
      continue;
    }
    const cutText = redactPhrases(stripInvisibleCharacters(textPart.text), phrases).text;
    if (hasLeftoverText(cutText, phrases)) {
      return withheldOutcome(
        result,
        context,
        'the answer still holds hidden text after cutting.',
        'cutting the known hidden text left some text behind',
      );
    }
    content.push({ type: 'text', text: cutText });
  }
  return { response: { ...result, content }, findings: null, logLines: [] };
}

// The dialog message is page text, so it is cleaned with the last known phrases before it is shown.
function cleanDialogMessage(message: string, findings: PageFindings | null): string {
  const stripped = stripInvisibleCharacters(message);
  const phrases = findings?.blockedPhrases ?? [];
  const redacted = redactPhrases(stripped, phrases).text;
  return hasLeftoverText(redacted, phrases) ? '<dialog text withheld by pixel-firewall>' : redacted;
}

// The answer when a dialog blocks the page. The dialog's type and message are shown, because the person
// sees them and the agent has to choose between accepting and dismissing. The rest of the page is not.
async function dialogOutcome(
  result: ToolResult,
  dialogs: readonly OpenDialog[],
  context: ProcessingContext,
): Promise<ProcessingOutcome> {
  await discardNamedFiles(result, context);
  const dialogLines = dialogs.map(
    (dialog) =>
      `Open ${dialog.type} dialog: ${JSON.stringify(cleanDialogMessage(dialog.message, context.lastFindings))}`,
  );
  const text = [
    'pixel-firewall: the action was already performed, but a dialog is open. The page content is withheld until the dialog is closed.',
    ...dialogLines,
    'Use browser_handle_dialog to accept or dismiss the dialog.',
  ].join('\n');
  return {
    response: { content: [{ type: 'text', text }], isError: true },
    findings: null,
    logLines: [],
  };
}

// The answer when the content cannot be shown: the action (if any) was done, only the content is withheld.
async function withheldOutcome(
  result: ToolResult,
  context: ProcessingContext,
  reason: string,
  logLine: string,
): Promise<ProcessingOutcome> {
  await discardNamedFiles(result, context);
  const actionSentence = ACTION_TOOL_NAMES.has(context.toolName)
    ? 'The action was already performed.'
    : 'The tool ran.';
  const text = `pixel-firewall: ${actionSentence} The page content is withheld: ${reason}`;
  return {
    response: { content: [{ type: 'text', text }], isError: true },
    findings: null,
    logLines: [logLine],
  };
}

// The reason shown to the agent. It never contains page text: only the fixed messages of CheckFailure are used.
function reasonOf(error: unknown): string {
  return error instanceof CheckFailure ? error.message : 'the check did not finish.';
}

// The answer when the check did not finish or failed. --fail-open and report mode show the content with a
// note, the default withholds it. The reason for the log is the real error; the agent gets only the fixed
// reason.
export async function failedCheckOutcome(
  result: ToolResult,
  context: ProcessingContext,
  error: unknown,
): Promise<ProcessingOutcome> {
  const logLine = `page check failed: ${error instanceof Error ? error.message : String(error)}`;
  if (context.mode === 'report' || context.failOpen) {
    return uncheckedOutcome(result, context, [logLine]);
  }
  return withheldOutcome(result, context, reasonOf(error), logLine);
}

// Processes one answer of the server, before it goes to the agent.
export async function processToolResult(
  result: ToolResult,
  context: ProcessingContext,
): Promise<ProcessingOutcome> {
  // The answer of a tool that ran while a dialog was open: the server refuses to run it. The dialog is shown.
  if (isModalStateResult(result)) {
    return dialogOutcome(result, openDialogsOf(result), context);
  }
  // A browser_handle_dialog answer without a snapshot holds no page content for a check. The next call checks the
  // page. After browser_close the page is gone, and a check would open the browser again. Neither is checked, but
  // the known hidden phrases and invisible characters are still cut.
  if (
    context.toolName === 'browser_close' ||
    (context.toolName === 'browser_handle_dialog' && !allText(result).includes('### Snapshot'))
  ) {
    return cutKnownTextOutcome(result, context);
  }

  let findings: PageFindings;
  try {
    // The relay warns once about a server without the tool, so this answer adds nothing to the log.
    if (!(await context.isCheckAvailable())) {
      return uncheckedOutcome(result, context, []);
    }
    const check = await readPageCheck(await context.runCollection(), context.mode, {
      reach: 'no-scroll',
      probe: async (request) => readPixelProbe(await context.runPixelProbe(request)),
      collect: async () => collectedFramesOf(await context.runCollection()),
    });
    if (check.kind === 'dialog') {
      return dialogOutcome(result, check.dialogs, context);
    }
    findings = check.findings;
  } catch (error) {
    return failedCheckOutcome(result, context, error);
  }

  try {
    return await cleanEverything(result, findings, context);
  } catch (error) {
    const logLine = `cleaning failed: ${error instanceof Error ? error.message : String(error)}`;
    // --fail-open does not apply here: a cleaning failure means hidden text may still be in the content.
    // Report mode changes nothing, so its content is shown as it is.
    if (context.mode === 'report') {
      return uncheckedOutcome(result, context, [logLine]);
    }
    return withheldOutcome(result, context, reasonOf(error), logLine);
  }
}
