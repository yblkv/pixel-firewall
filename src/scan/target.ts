import { stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const LOCAL_PAGE_EXTENSIONS = ['.html', '.htm'];
// "http://" or "https://", in any letter case.
const WEB_ADDRESS_PATTERN = /^https?:\/\//i;
// "localhost:3000" or "example.com:8080/x": a host with a port looks like a scheme, so it is checked first.
const HOST_WITH_PORT_PATTERN = /^[^\s/:]+:\d+(?:[/?#]|$)/;
// Any other scheme, such as "ftp://", "file://", "javascript:" or "data:".
const OTHER_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
// Things that are meant as a path: "./x", "../x", "/x", "~/x", or a name ending in .html or .htm.
const PATH_LIKE_PATTERN = /^(?:\.{1,2}\/|\/|~\/)|\.html?$/i;

async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    // Missing or unreadable: it is not a file we can open.
    return false;
  }
}

// Checks that the address parses and has a host. "new URL" accepts some odd input, so the host is
// checked as well.
function parseWebAddress(address: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch (error) {
    throw new Error(`Not a valid address: ${address}`, { cause: error });
  }
  if (url.hostname === '') {
    throw new Error(`Not a valid address: ${address}`);
  }
  return url.href;
}

// Turns what the user typed into the address the browser opens. An existing file always wins, so
// that "example.com" is read as https://example.com only when there is no such file.
export async function resolveScanTarget(target: string): Promise<string> {
  const trimmedTarget = target.trim();
  if (trimmedTarget === '') {
    throw new Error('Give a web address or a path to a .html file.');
  }

  const localPath = resolve(trimmedTarget);
  if (await isRegularFile(localPath)) {
    if (!LOCAL_PAGE_EXTENSIONS.includes(extname(localPath).toLowerCase())) {
      throw new Error(`Only .html files can be checked as local files: ${trimmedTarget}`);
    }
    return pathToFileURL(localPath).href;
  }

  if (WEB_ADDRESS_PATTERN.test(trimmedTarget)) {
    return parseWebAddress(trimmedTarget);
  }
  if (HOST_WITH_PORT_PATTERN.test(trimmedTarget)) {
    return parseWebAddress(`https://${trimmedTarget}`);
  }
  if (OTHER_SCHEME_PATTERN.test(trimmedTarget)) {
    throw new Error(
      `Unsupported address: ${trimmedTarget}. Use an http or https address, or a path to a .html file.`,
    );
  }
  if (PATH_LIKE_PATTERN.test(trimmedTarget)) {
    throw new Error(`File not found: ${trimmedTarget}`);
  }
  return parseWebAddress(`https://${trimmedTarget}`);
}
