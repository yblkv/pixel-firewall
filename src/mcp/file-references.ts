import { join, resolve } from 'node:path';

// The server writes links to its files on lines of its own: "- [Snapshot](path)" and "- New console entries:
// path#L1". Page text is always quoted or escaped in an answer, so it never starts such a line, and a page
// cannot make the proxy look at a file of its choice.
const SERVER_LINK_LINE = /^- \[[^\]\n]*\]\(([^()\n]+)\)[ \t]*$/gm;
const CONSOLE_LINK_LINE = /^- New console entries: ([^\n]+?)(?:#L\d+)?[ \t]*$/gm;

// "https://..." and other addresses are not files.
const ADDRESS_PATTERN = /^[a-z][a-z0-9+.-]*:/i;

// The file names that the server links to in a text, in order, without repeats.
export function serverFileReferencesIn(text: string): string[] {
  const references = [
    ...[...text.matchAll(SERVER_LINK_LINE)].map((match) => (match[1] ?? '').trim()),
    ...[...text.matchAll(CONSOLE_LINK_LINE)].map((match) => (match[1] ?? '').trim()),
  ].filter((reference) => reference !== '' && !ADDRESS_PATTERN.test(reference));
  return [...new Set(references)];
}

// Where a name from the response may be: an absolute name is only itself, a relative name is resolved
// against each known folder. The first folder is the one the server most likely used.
export function candidatePathsOf(name: string, knownFolders: readonly string[]): string[] {
  if (name.startsWith('/')) {
    return [name];
  }
  return [...new Set(knownFolders.map((folder) => resolve(folder, name)))];
}

// The folder where the server keeps its output: .playwright-mcp inside a folder.
export function outputFolderIn(folder: string): string {
  return join(folder, '.playwright-mcp');
}
