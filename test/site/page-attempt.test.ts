import { describe, expect, it } from 'vitest';
import { isNetworkError } from '../../src/site/network-error.js';
import { attemptPage } from '../../src/site/page-attempt.js';
import type { SiteScanPageResult } from '../../src/site/site-types.js';

const ANSWER: SiteScanPageResult = {
  finalUrl: 'https://example.com/',
  title: 'Home',
  findings: [],
  isComplete: true,
  incompleteReasons: [],
  warnings: [],
  links: [],
  textureAreas: [],
  screenshot: null,
};

// A check that throws the given errors in turn, then answers. Counts how often it was called.
function scriptedCheck(answers: readonly (SiteScanPageResult | Error)[]): {
  scanOne: (url: string, signal: AbortSignal) => Promise<SiteScanPageResult>;
  readonly callCount: () => number;
} {
  let calls = 0;
  return {
    callCount: () => calls,
    scanOne: async () => {
      const answer = answers[calls];
      calls++;
      if (answer === undefined) {
        throw new Error('no answer prepared');
      }
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
  };
}

describe('attemptPage', () => {
  it('tries again once after a network error, and the second answer counts', async () => {
    const check = scriptedCheck([
      new Error('page.goto: net::ERR_CONNECTION_RESET at https://example.com/'),
      ANSWER,
    ]);

    const attempt = await attemptPage(
      'https://example.com/',
      check.scanOne,
      new AbortController().signal,
    );

    expect(attempt.kind).toBe('checked');
    expect(check.callCount()).toBe(2);
  });

  it('does not try again after a page error that is not a network error', async () => {
    const check = scriptedCheck([new Error('the page script crashed'), ANSWER]);

    const attempt = await attemptPage(
      'https://example.com/',
      check.scanOne,
      new AbortController().signal,
    );

    expect(attempt).toEqual({ kind: 'failed', reason: 'the page script crashed' });
    expect(check.callCount()).toBe(1);
  });

  it('gives up after the second network error, with the reason', async () => {
    const check = scriptedCheck([
      new Error('net::ERR_NAME_NOT_RESOLVED'),
      new Error('net::ERR_NAME_NOT_RESOLVED'),
    ]);

    const attempt = await attemptPage(
      'https://example.com/',
      check.scanOne,
      new AbortController().signal,
    );

    expect(attempt).toEqual({ kind: 'failed', reason: 'net::ERR_NAME_NOT_RESOLVED' });
    expect(check.callCount()).toBe(2);
  });

  it('records a failure when the check throws without a message', async () => {
    const attempt = await attemptPage(
      'https://example.com/',
      () => Promise.reject(new Error('')),
      new AbortController().signal,
    );

    expect(attempt.kind === 'failed' && attempt.reason.length > 0).toBe(true);
  });

  it('turns a synchronous throw of the check into a failed page, not a crash of the crawl', async () => {
    const attempt = await attemptPage(
      'https://example.com/',
      () => {
        throw new Error('thrown at once');
      },
      new AbortController().signal,
    );

    expect(attempt).toEqual({ kind: 'failed', reason: 'thrown at once' });
  });

  it('gives up at once when the signal is aborted, even if the check never ends', async () => {
    const controller = new AbortController();
    const attemptPromise = attemptPage(
      'https://example.com/',
      () => {
        controller.abort();
        return new Promise<SiteScanPageResult>(() => undefined);
      },
      controller.signal,
    );

    await expect(attemptPromise).resolves.toEqual({ kind: 'interrupted' });
  });

  it('does not start a check when the signal is aborted already', async () => {
    const controller = new AbortController();
    controller.abort();
    const check = scriptedCheck([ANSWER]);

    const attempt = await attemptPage('https://example.com/', check.scanOne, controller.signal);

    expect(attempt).toEqual({ kind: 'interrupted' });
    expect(check.callCount()).toBe(0);
  });
});

describe('isNetworkError', () => {
  it('recognises a connection error code, also when it is in the cause', () => {
    const codeError = Object.assign(new Error('socket'), { code: 'ECONNRESET' });
    const wrapped = new Error('the page did not load', { cause: codeError });

    expect(isNetworkError(codeError)).toBe(true);
    expect(isNetworkError(wrapped)).toBe(true);
  });

  it('recognises a browser network failure by its message', () => {
    expect(isNetworkError(new Error('net::ERR_TIMED_OUT'))).toBe(true);
  });

  it('does not treat an ordinary error or a non-error value as a network error', () => {
    expect(isNetworkError(new Error('TypeError: x is undefined'))).toBe(false);
    expect(isNetworkError('ECONNRESET')).toBe(false);
  });
});
