import type { PolicyMode } from '../core/policy.js';
import { stripInvisibleCharacters } from '../injection/normalize.js';
import { cleanScreenshot } from '../pixels/clean.js';
import type { OcrEngine } from '../pixels/ocr-engine.js';
import { CheckFailure } from './check-failure.js';
import type { PageFindings } from './page-findings.js';
import { hasLeftoverText, redactConsoleLines, redactPhrases } from './redact-text.js';
import { imageOfPart, type ToolResult, textOfPart } from './tool-result.js';
import { cutUnseenCommands } from './unseen-commands.js';
import { isSnapshotText, withholdFrameContents } from './withhold-frames.js';

// What the cleaning needs to know. findings is null when the page was not checked: then only invisible
// characters, console lines and images are cleaned.
export interface CleaningContext {
  readonly findings: PageFindings | null;
  readonly mode: PolicyMode;
  // Created on first use and closed by the proxy when it stops.
  readonly getOcrEngine: () => OcrEngine;
}

// The kind of text: console output is cleaned line by line as well.
export type TextKind = 'page' | 'console';

export interface CleanedText {
  readonly text: string;
  // Hidden text occurrences cut out of this text.
  readonly removedCount: number;
  // Iframes whose content was withheld because a frame of the page could not be checked.
  readonly withheldFrameCount: number;
}

// Cleans one text. The order matters: frames are withheld first, then the phrases are cut, then the
// console lines are checked, and the control runs last on the result.
export function cleanText(text: string, context: CleaningContext, kind: TextKind): CleanedText {
  // 'report' changes nothing: the text goes out as it is, and the findings are only counted.
  if (context.mode === 'report') {
    return { text, removedCount: 0, withheldFrameCount: 0 };
  }
  let current = text;
  let withheldFrameCount = 0;
  let removedCount = 0;
  const findings = context.findings;

  if (findings !== null && findings.skippedFrames.length > 0 && isSnapshotText(current)) {
    const withholding = withholdFrameContents(current);
    // A snapshot without any iframe means the unchecked frame is not separated from the page. Its
    // content cannot be told apart, so nothing of this text is shown.
    if (withholding.withheldCount === 0) {
      throw new CheckFailure('A frame of the page could not be checked and cannot be separated.');
    }
    current = withholding.text;
    withheldFrameCount = withholding.withheldCount;
  }

  if (findings !== null) {
    const redaction = redactPhrases(current, findings.blockedPhrases);
    current = redaction.text;
    removedCount += redaction.removedCount;
    // Second layer, for page text only: a command that is not one of the known phrases (for example a text that
    // changes on the page) is cut when no visible sentence of the page says the same. A console line is not shown
    // on the page, so it keeps its own marker below.
    if (kind === 'page') {
      const unseenCut = cutUnseenCommands(current, findings.visibleSentences);
      current = unseenCut.text;
      removedCount += unseenCut.removedCount;
    }
  } else {
    current = stripInvisibleCharacters(current);
  }

  if (kind === 'console') {
    const consoleRedaction = redactConsoleLines(current);
    current = consoleRedaction.text;
    removedCount += consoleRedaction.removedCount;
  }

  // The control: nothing of the blocked text may be left, and no invisible character.
  if (findings !== null) {
    if (hasLeftoverText(current, findings.blockedPhrases)) {
      throw new CheckFailure('Hidden text is still present after cleaning.');
    }
  } else if (stripInvisibleCharacters(current) !== current) {
    throw new CheckFailure('Invisible characters are still present after cleaning.');
  }
  return { text: current, removedCount, withheldFrameCount };
}

export interface CleanedImage {
  readonly data: string;
  // Hidden text areas painted over in this image.
  readonly blockedAreaCount: number;
  readonly blockedRules: readonly string[];
}

// Cleans one image (base64 in, base64 out). The MIME type is kept, because the format does not change.
export async function cleanImage(
  data: string,
  mimeType: string,
  context: CleaningContext,
): Promise<CleanedImage> {
  let screenshot: Awaited<ReturnType<typeof cleanScreenshot>>;
  try {
    screenshot = await cleanScreenshot(Buffer.from(data, 'base64'), {
      mode: context.mode,
      ocrEngine: context.getOcrEngine(),
    });
  } catch (error) {
    throw new CheckFailure(`The image could not be checked (${mimeType}).`, { cause: error });
  }
  const blocked = screenshot.findings.filter((entry) => entry.decision.action === 'block');
  return {
    data: screenshot.image.toString('base64'),
    blockedAreaCount: blocked.length,
    blockedRules: blocked.map((entry) => entry.finding.rule),
  };
}

// What the cleaning removed from one tool result. The proxy turns it into the note for the agent.
export interface CleanedResult {
  readonly result: ToolResult;
  readonly removedTextCount: number;
  readonly removedImageAreaCount: number;
  readonly withheldFrameCount: number;
  // Unique rules of everything removed (no text), for the note.
  readonly removedRules: readonly string[];
}

// Cleans every part of a tool result. A part that is neither text nor image cannot be checked, so the
// whole result fails.
export async function cleanToolResult(
  result: ToolResult,
  context: CleaningContext,
  kind: TextKind,
): Promise<CleanedResult> {
  const content: unknown[] = [];
  let removedTextCount = 0;
  let removedImageAreaCount = 0;
  let withheldFrameCount = 0;
  const removedRules = new Set<string>();

  for (const part of result.content) {
    const text = textOfPart(part);
    if (text !== null) {
      const cleaned = cleanText(text.text, context, kind);
      removedTextCount += cleaned.removedCount;
      withheldFrameCount += cleaned.withheldFrameCount;
      if (cleaned.removedCount > 0 && context.findings !== null) {
        for (const rule of context.findings.blockedRules) {
          removedRules.add(rule);
        }
      }
      content.push({ type: 'text', text: cleaned.text });
      continue;
    }
    const image = imageOfPart(part);
    if (image !== null) {
      const cleaned = await cleanImage(image.data, image.mimeType, context);
      removedImageAreaCount += cleaned.blockedAreaCount;
      for (const rule of cleaned.blockedRules) {
        removedRules.add(rule);
      }
      content.push({ type: 'image', data: cleaned.data, mimeType: image.mimeType });
      continue;
    }
    throw new CheckFailure('The response has content that cannot be checked.');
  }

  return {
    result: { ...result, content },
    removedTextCount,
    removedImageAreaCount,
    withheldFrameCount,
    removedRules: [...removedRules],
  };
}
