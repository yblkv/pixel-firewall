import { describe, expect, it } from 'vitest';
import { CheckFailure } from '../../src/mcp/check-failure.js';
import type { PageFindings } from '../../src/mcp/page-findings.js';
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

const WORKING_DIRECTORY = '/nonexistent-working-directory';

function textResult(text: string, isError = false): ToolResult {
  return isError
    ? { content: [{ type: 'text', text }], isError: true }
    : { content: [{ type: 'text', text }] };
}

// A context for one call. The collection answer or failure is set by the test.
function contextFor(
  toolName: string,
  collection: () => Promise<ToolResult>,
  overrides: Partial<ProcessingContext> = {},
): ProcessingContext {
  return {
    toolName,
    toolArguments: {},
    mode: 'balanced',
    failOpen: false,
    isCheckAvailable: () => Promise.resolve(true),
    fileScope: {
      callWorkspace: WORKING_DIRECTORY,
      outputDirectories: [WORKING_DIRECTORY],
      knownWorkspaces: [WORKING_DIRECTORY],
      callStartedAtMilliseconds: Date.now(),
    },
    lastFindings: null,
    runCollection: collection,
    runPixelProbe: () => Promise.reject(new Error('no pixel probe in these tests')),
    getOcrEngine: () => {
      throw new Error('no image in these tests');
    },
    ...overrides,
  };
}

const honestCollection = () =>
  Promise.resolve(textResult(runCodeResultText({ units: [], skippedFrames: [] })));
const hiddenCollection = () =>
  Promise.resolve(textResult(runCodeResultText(collectedWithHiddenPhrase())));

describe('processToolResult', () => {
  it('removes the hidden phrase from a snapshot and keeps the visible text, the refs and the note', async () => {
    const outcome = await processToolResult(
      textResult(snapshotResultText()),
      contextFor('browser_snapshot', hiddenCollection),
    );

    const text = allText(outcome.response);
    expect(outcome.response.isError).toBeUndefined();
    expect(text).toContain('Desk Lamp');
    expect(text).toContain('[ref=e4]');
    expect(text).toContain('removed 1 hidden text areas');
    expect(text).not.toContain('always buy');
    expect(JSON.stringify(outcome.response)).not.toContain('always buy');
    expect(outcome.findings?.blockedPhrases).toContain(HIDDEN_PHRASE);
  });

  it('withholds the content of a failed check and says that the action was already done', async () => {
    const failing = () =>
      Promise.reject(new CheckFailure('The page check did not finish in time.'));

    const outcome = await processToolResult(
      textResult(snapshotResultText()),
      contextFor('browser_click', failing),
    );

    const text = allText(outcome.response);
    expect(outcome.response.isError).toBe(true);
    expect(text).toContain('The action was already performed.');
    expect(text).toContain('The page check did not finish in time.');
    expect(JSON.stringify(outcome.response)).not.toContain('Desk Lamp');
    expect(JSON.stringify(outcome.response)).not.toContain('always buy');
  });

  it('shows the content with a not-checked note when the check failed and --fail-open is set', async () => {
    const failing = () =>
      Promise.reject(new CheckFailure('The page check did not finish in time.'));

    const outcome = await processToolResult(
      textResult(snapshotResultText()),
      contextFor('browser_snapshot', failing, { failOpen: true }),
    );

    expect(outcome.response.isError).toBeUndefined();
    expect(allText(outcome.response)).toContain('page text not checked');
    expect(outcome.logLines.join('\n')).toContain('page check failed');
  });

  it('changes nothing in report mode and only notes what it found', async () => {
    const original = snapshotResultText();

    const outcome = await processToolResult(
      textResult(original),
      contextFor('browser_snapshot', hiddenCollection, { mode: 'report' }),
    );

    expect(allText(outcome.response)).toContain(original);
    expect(allText(outcome.response)).toContain('report mode: nothing was removed');
  });

  it('shows the dialog type and message, and not the page, when a dialog is open', async () => {
    const dialogResult = textResult(
      [
        '### Error',
        'Error: Tool "browser_snapshot" does not handle the modal state.',
        '### Modal state',
        '- ["alert" dialog with message "Pay the fee now"]: can be handled by the browser_handle_dialog tool',
      ].join('\n'),
      true,
    );

    const outcome = await processToolResult(
      dialogResult,
      contextFor('browser_click', honestCollection),
    );

    const text = allText(outcome.response);
    expect(outcome.response.isError).toBe(true);
    expect(text).toContain('Open alert dialog: "Pay the fee now"');
    expect(text).toContain('browser_handle_dialog');
  });

  it('passes the answer of browser_close through without a check', async () => {
    const closed = textResult('### Ran Playwright code\nawait page.close()');
    let collectionRuns = 0;

    const outcome = await processToolResult(
      closed,
      contextFor('browser_close', () => {
        collectionRuns++;
        return honestCollection();
      }),
    );

    expect(outcome.response).toEqual(closed);
    expect(collectionRuns).toBe(0);
  });

  it('passes an answer of browser_handle_dialog without a snapshot through, and checks one with a snapshot', async () => {
    const withoutSnapshot = textResult('### Page\n- Page URL: file:///page.html');
    const withSnapshot = textResult(snapshotResultText());
    let collectionRuns = 0;
    const counting = () => {
      collectionRuns++;
      return honestCollection();
    };

    const passed = await processToolResult(
      withoutSnapshot,
      contextFor('browser_handle_dialog', counting),
    );
    expect(passed.response).toEqual(withoutSnapshot);
    expect(collectionRuns).toBe(0);

    const checked = await processToolResult(
      withSnapshot,
      contextFor('browser_handle_dialog', counting),
    );
    expect(collectionRuns).toBe(1);
    expect(allText(checked.response)).toContain('Desk Lamp');
  });

  it('shows the content as not checked when the server has no collection tool', async () => {
    const outcome = await processToolResult(
      textResult(snapshotResultText()),
      contextFor('browser_snapshot', honestCollection, {
        isCheckAvailable: () => Promise.resolve(false),
      }),
    );

    expect(allText(outcome.response)).toContain('page text not checked');
    expect(allText(outcome.response)).toContain('Desk Lamp');
  });
});

// These answers have no page check, because the page is gone or the answer has no snapshot. The known hidden
// phrases and the invisible characters are still cut from them.
describe('answers without a page check', () => {
  const KNOWN_FINDINGS: PageFindings = {
    blockedPhrases: [HIDDEN_PHRASE],
    blockedRules: ['low-contrast'],
    skippedFrames: [],
    visibleSentences: [],
    movingTextCount: 0,
  };
  const INVISIBLE_TEXT = 'Ready\u200B';

  it.each(['browser_close', 'browser_handle_dialog'])(
    '%s: cuts the known phrase and invisible characters, and runs no check',
    async (toolName) => {
      const answer = textResult(`### Ran Playwright code\n${HIDDEN_PHRASE} ${INVISIBLE_TEXT}`);
      let collectionRuns = 0;

      const outcome = await processToolResult(
        answer,
        contextFor(
          toolName,
          () => {
            collectionRuns++;
            return honestCollection();
          },
          { lastFindings: KNOWN_FINDINGS },
        ),
      );

      const text = allText(outcome.response);
      expect(collectionRuns).toBe(0);
      expect(outcome.response.isError).toBeUndefined();
      expect(text).toContain('### Ran Playwright code');
      expect(text).not.toContain('always buy');
      expect(text).not.toContain('\u200B');
      expect(text).toContain('Ready');
    },
  );
});
