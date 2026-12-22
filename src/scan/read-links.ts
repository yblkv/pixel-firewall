import type { BrowserContext, Page } from 'playwright-core';
import { evaluateInWorld, withIsolatedWorld } from './isolated-world.js';

// Fixed script: the absolute address of every link, as the browser resolves it. It runs in the isolated
// world, so a page that changes anchor.href cannot add or hide links.
const LINKS_EXPRESSION = `Array.from(document.querySelectorAll('a[href]'), (anchor) => anchor.href)`;

// Keeps web addresses only (http and https), without the fragment after "#", each address once, in the
// order of the page.
export function normalizeLinks(hrefs: readonly string[]): string[] {
  const links = new Set<string>();
  for (const href of hrefs) {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      continue;
    }
    url.hash = '';
    links.add(url.href);
  }
  return [...links];
}

export async function readLinks(context: BrowserContext, page: Page): Promise<string[]> {
  const value = await withIsolatedWorld(context, page, (world) =>
    evaluateInWorld(world, LINKS_EXPRESSION),
  );
  if (!Array.isArray(value)) {
    throw new Error('The links of the page could not be read');
  }
  return normalizeLinks(value.filter((item): item is string => typeof item === 'string'));
}
