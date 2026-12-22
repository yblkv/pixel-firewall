import {
  MAXIMUM_REDIRECTS,
  ROBOTS_MAXIMUM_BYTES,
  ROBOTS_TIMEOUT_MILLISECONDS,
  ROBOTS_USER_AGENT,
} from './crawl-limits.js';
import type { ResourceLoader, ResourceResponse } from './site-types.js';

export interface HttpLoaderOptions {
  // Replaced in tests, so they run without a network. Default: the global fetch.
  readonly fetchFunction?: typeof fetch;
  // A redirect may only lead to an address for which this returns true. It keeps a public site's
  // robots.txt from sending the crawl to an internal address.
  readonly isAllowedAddress: (address: string) => boolean;
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

// Reads the body up to the byte limit. A longer body is cut, and the answer says so.
async function readLimitedText(
  response: Response,
  maximumBytes: number,
): Promise<{ text: string; isTruncated: boolean }> {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    return { text: '', isTruncated: false };
  }
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let isTruncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    totalBytes += value.byteLength;
    if (totalBytes > maximumBytes) {
      isTruncated = true;
      await reader.cancel();
      break;
    }
  }
  const bytes = Buffer.concat(chunks).subarray(0, maximumBytes);
  return { text: new TextDecoder().decode(bytes), isTruncated };
}

// Downloads a small text file with the limits of crawl-limits.ts: a time limit, a byte limit and at
// most five redirects. Every redirect is checked with isAllowedAddress before it is followed.
export function createHttpLoader(options: HttpLoaderOptions): ResourceLoader {
  const fetchFunction = options.fetchFunction ?? fetch;
  return async (address) => {
    let currentAddress = address;
    for (let redirectCount = 0; redirectCount <= MAXIMUM_REDIRECTS; redirectCount++) {
      if (!options.isAllowedAddress(currentAddress)) {
        throw new Error('the address leads to another site, so it is not read');
      }
      const response = await fetchFunction(currentAddress, {
        // Redirects are followed here, one by one, so each target can be checked.
        redirect: 'manual',
        signal: AbortSignal.timeout(ROBOTS_TIMEOUT_MILLISECONDS),
        headers: { 'user-agent': ROBOTS_USER_AGENT },
      });
      if (isRedirect(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (location === null) {
          throw new Error(`HTTP ${response.status} without a Location header`);
        }
        currentAddress = new URL(location, currentAddress).href;
        continue;
      }
      const { text, isTruncated } = await readLimitedText(response, ROBOTS_MAXIMUM_BYTES);
      const answer: ResourceResponse = { status: response.status, body: text, isTruncated };
      return answer;
    }
    throw new Error(`more than ${MAXIMUM_REDIRECTS} redirects`);
  };
}
