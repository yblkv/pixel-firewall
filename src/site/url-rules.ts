import { MAXIMUM_URL_LENGTH, SHOWN_ADDRESS_LENGTH } from './crawl-limits.js';
import type { SkipReason } from './site-types.js';

// Words that look like a button which changes something on the site. The crawl only reads pages,
// so it never opens such an address. Matched as a whole path segment, or as a parameter name or value.
const ACTION_WORDS = new Set([
  'logout',
  'signout',
  'sign-out',
  'delete',
  'remove',
  'unsubscribe',
  'add-to-cart',
  'checkout',
]);

// Files that are not web pages. The crawl does not download them.
const FILE_EXTENSIONS = new Set([
  'pdf',
  'zip',
  'dmg',
  'pkg',
  'exe',
  'msi',
  'apk',
  'iso',
  'tar',
  'gz',
  'rar',
  '7z',
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'svg',
  'bmp',
  'ico',
  'mp3',
  'wav',
  'ogg',
  'mp4',
  'mov',
  'avi',
  'webm',
  'mkv',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'ods',
]);

// Parameters that only say where a visitor came from. They do not change the page, so they are removed,
// and the same page is not checked twice.
function isTrackingParameter(name: string): boolean {
  return name.startsWith('utm_') || name === 'gclid' || name === 'fbclid';
}

// A shortened address for the report. The login and password must be removed before this is called.
export function shortenAddress(address: string): string {
  return address.length > SHOWN_ADDRESS_LENGTH
    ? `${address.slice(0, SHOWN_ADDRESS_LENGTH)}...`
    : address;
}

// Decodes a path segment, or returns it as it is when it is not valid percent-encoding.
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

// The site a page belongs to. "www." is ignored, and so is the protocol, so http and https of one host
// are one site. A port is part of the site, because a different port is usually a different server.
export function siteKeyOf(url: URL): string {
  if (url.protocol === 'file:') {
    return 'file:';
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  return url.port === '' ? host : `${host}:${url.port}`;
}

// The identity of a page before it is opened: the site, the path and the query. The protocol and "www."
// do not change it, so http://example.com/a and https://www.example.com/a are one page.
export function pageKeyOf(url: URL): string {
  return `${siteKeyOf(url)}${url.pathname}${url.search}`;
}

// Checks a link found on a page, or the start address. Returns the address in normalized form, or the
// reason the crawl must not open it.
export type AddressVerdict =
  | { readonly kind: 'accepted'; readonly url: URL }
  | {
      readonly kind: 'skipped';
      readonly reason: SkipReason;
      readonly detail: string;
      readonly shownUrl: string;
    };

function skipped(reason: SkipReason, detail: string, shownUrl: string): AddressVerdict {
  return { kind: 'skipped', reason, detail, shownUrl: shortenAddress(shownUrl) };
}

// Removes what does not change the page: the fragment (#part), tracking parameters, and the order of
// the parameters. The address then has one form, so the same page is not found twice.
function normalizeAddress(url: URL): URL {
  url.hash = '';
  const keptEntries = [...url.searchParams.entries()].filter(
    ([name]) => !isTrackingParameter(name),
  );
  const sortedParameters = new URLSearchParams(keptEntries);
  sortedParameters.sort();
  url.search = sortedParameters.toString();
  return url;
}

// Action words and file types are looked at in the normalized address, so the check is the same
// for every form of the same page.
function findActionReason(url: URL): boolean {
  const pathWords = url.pathname.split('/').map(decodeSegment);
  const parameterWords = [...url.searchParams.entries()].flat();
  return [...pathWords, ...parameterWords].some((word) => ACTION_WORDS.has(word.toLowerCase()));
}

function isFileAddress(url: URL): boolean {
  const lastSegment = decodeSegment(url.pathname.split('/').pop() ?? '');
  const extensionMatch = /\.([a-z0-9]+)$/i.exec(lastSegment);
  return extensionMatch !== null && FILE_EXTENSIONS.has(extensionMatch[1]?.toLowerCase() ?? '');
}

// Checks one link. The order matters: the cheap and dangerous checks come first, and a login and
// password are removed before the address is shown anywhere.
export function checkLinkAddress(href: string, baseUrl: string): AddressVerdict {
  let url: URL;
  try {
    url = new URL(href, baseUrl);
  } catch {
    // The address is not shown: it may hold a login and password that cannot be cleaned up.
    return skipped('invalid', 'not a web address', 'invalid address');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    url.username = '';
    url.password = '';
    return skipped('unsafe-scheme', `the ${url.protocol} scheme is not followed`, url.href);
  }
  if (url.username !== '' || url.password !== '') {
    // The login and password are removed, so neither can reach the report.
    url.username = '';
    url.password = '';
    return skipped(
      'credentials',
      'the address has a login and password; it is not opened',
      url.href,
    );
  }
  if (url.href.length > MAXIMUM_URL_LENGTH) {
    return skipped(
      'limit',
      `the address is longer than ${MAXIMUM_URL_LENGTH} characters`,
      url.href,
    );
  }
  const normalizedUrl = normalizeAddress(url);
  if (isFileAddress(normalizedUrl)) {
    return skipped('file', 'a file, not a web page', normalizedUrl.href);
  }
  if (findActionReason(normalizedUrl)) {
    return skipped(
      'action',
      'the address looks like an action (logout, delete, ...)',
      normalizedUrl.href,
    );
  }
  return { kind: 'accepted', url: normalizedUrl };
}

// The start address is typed by the user, so a bad one is an error for the caller, not a skipped link.
// A file: address is allowed here only; the crawl never follows file: links.
export function parseStartAddress(startUrl: string): URL {
  let url: URL;
  try {
    url = new URL(startUrl);
  } catch {
    // The address is not repeated in the message: it may hold a login and password.
    throw new Error('The start address is not a valid web address.');
  }
  if (url.username !== '' || url.password !== '') {
    // The message does not repeat the address, so the login and password are not printed.
    throw new Error(
      'The start address has a login and password in it. Remove them: they are never used.',
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'file:') {
    throw new Error(`The start address must be http, https or file: ${url.protocol}`);
  }
  return normalizeAddress(url);
}
