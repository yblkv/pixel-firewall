import { describe, expect, it } from 'vitest';
import { MAXIMUM_REDIRECTS, ROBOTS_MAXIMUM_BYTES } from '../../src/site/crawl-limits.js';
import { createHttpLoader } from '../../src/site/http-loader.js';

// Answers from a list of responses, one per call, and records what the loader asked for.
function createScriptedFetch(answers: readonly (Response | Error)[]): {
  fetchFunction: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly calls: { address: string; init: RequestInit | undefined }[];
} {
  const calls: { address: string; init: RequestInit | undefined }[] = [];
  let answerIndex = 0;
  return {
    calls,
    fetchFunction: async (input, init) => {
      calls.push({ address: String(input), init });
      const answer = answers[answerIndex];
      answerIndex++;
      if (answer === undefined) {
        throw new Error('the test asked for more answers than it prepared');
      }
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
  };
}

const ALLOW_EXAMPLE = (address: string): boolean => address.startsWith('https://example.com/');

describe('createHttpLoader', () => {
  it('returns the status and the body of the answer', async () => {
    const scripted = createScriptedFetch([new Response('User-agent: *', { status: 200 })]);
    const loader = createHttpLoader({
      fetchFunction: scripted.fetchFunction,
      isAllowedAddress: ALLOW_EXAMPLE,
    });

    const answer = await loader('https://example.com/robots.txt');

    expect(answer).toEqual({ status: 200, body: 'User-agent: *', isTruncated: false });
  });

  it('asks for manual redirects, a timeout and the crawler user agent', async () => {
    const scripted = createScriptedFetch([new Response('', { status: 200 })]);
    const loader = createHttpLoader({
      fetchFunction: scripted.fetchFunction,
      isAllowedAddress: ALLOW_EXAMPLE,
    });

    await loader('https://example.com/robots.txt');

    const init = scripted.calls[0]?.init;
    expect(init?.redirect).toBe('manual');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get('user-agent')).toBe('pixel-firewall');
  });

  it('follows a redirect to an allowed address and reads the final body', async () => {
    const scripted = createScriptedFetch([
      new Response(null, { status: 301, headers: { location: '/moved/robots.txt' } }),
      new Response('Disallow: /x', { status: 200 }),
    ]);
    const loader = createHttpLoader({
      fetchFunction: scripted.fetchFunction,
      isAllowedAddress: ALLOW_EXAMPLE,
    });

    const answer = await loader('https://example.com/robots.txt');

    expect(answer.body).toBe('Disallow: /x');
    expect(scripted.calls[1]?.address).toBe('https://example.com/moved/robots.txt');
  });

  it('refuses a redirect to another site, so robots.txt cannot send the crawl elsewhere', async () => {
    const scripted = createScriptedFetch([
      new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/robots.txt' } }),
    ]);
    const loader = createHttpLoader({
      fetchFunction: scripted.fetchFunction,
      isAllowedAddress: ALLOW_EXAMPLE,
    });

    await expect(loader('https://example.com/robots.txt')).rejects.toThrow('another site');
    expect(scripted.calls).toHaveLength(1);
  });

  it('stops after the maximum number of redirects', async () => {
    const answers = Array.from(
      { length: MAXIMUM_REDIRECTS + 1 },
      () => new Response(null, { status: 302, headers: { location: '/again' } }),
    );
    const scripted = createScriptedFetch(answers);
    const loader = createHttpLoader({
      fetchFunction: scripted.fetchFunction,
      isAllowedAddress: ALLOW_EXAMPLE,
    });

    await expect(loader('https://example.com/robots.txt')).rejects.toThrow('redirects');
    expect(scripted.calls).toHaveLength(MAXIMUM_REDIRECTS + 1);
  });

  it('rejects a redirect that has no Location header', async () => {
    const scripted = createScriptedFetch([new Response(null, { status: 302 })]);
    const loader = createHttpLoader({
      fetchFunction: scripted.fetchFunction,
      isAllowedAddress: ALLOW_EXAMPLE,
    });

    await expect(loader('https://example.com/robots.txt')).rejects.toThrow('Location');
  });

  it('cuts a body longer than the byte limit and says so', async () => {
    const longBody = 'a'.repeat(ROBOTS_MAXIMUM_BYTES + 1000);
    const scripted = createScriptedFetch([new Response(longBody, { status: 200 })]);
    const loader = createHttpLoader({
      fetchFunction: scripted.fetchFunction,
      isAllowedAddress: ALLOW_EXAMPLE,
    });

    const answer = await loader('https://example.com/robots.txt');

    expect(answer.isTruncated).toBe(true);
    expect(answer.body.length).toBe(ROBOTS_MAXIMUM_BYTES);
  });

  it('passes a network failure on to the caller', async () => {
    const scripted = createScriptedFetch([new Error('fetch failed')]);
    const loader = createHttpLoader({
      fetchFunction: scripted.fetchFunction,
      isAllowedAddress: ALLOW_EXAMPLE,
    });

    await expect(loader('https://example.com/robots.txt')).rejects.toThrow('fetch failed');
  });
});
