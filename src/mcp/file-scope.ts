import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { outputFolderIn } from './file-references.js';

// The tools whose filename argument names a file the server reads, not one it writes. Their files hold the
// agent's own input, so they are not page output and are not checked.
export const INPUT_FILE_TOOL_NAMES: ReadonlySet<string> = new Set([
  'browser_run_code_unsafe',
  'browser_set_storage_state',
]);

// Where the files of one call may be, as far as the proxy knows the server's folders.
export interface FileScope {
  // The folder where this call's relative names are resolved (the server's workspace for the call).
  readonly callWorkspace: string;
  // Every folder where the server may write its files.
  readonly outputDirectories: readonly string[];
  // Every folder that a relative name may be resolved against. The call workspace comes first.
  readonly knownWorkspaces: readonly string[];
  readonly callStartedAtMilliseconds: number;
}

// The local folders of a roots/list answer, in order. A root that is not a local file is skipped, the same
// way the server skips it. A malformed answer gives no roots.
export function rootPathsOf(listing: unknown): string[] {
  if (typeof listing !== 'object' || listing === null || !('roots' in listing)) {
    return [];
  }
  if (!Array.isArray(listing.roots)) {
    return [];
  }
  return listing.roots.flatMap((root: unknown) => {
    if (typeof root !== 'object' || root === null || !('uri' in root)) {
      return [];
    }
    if (typeof root.uri !== 'string') {
      return [];
    }
    try {
      return [fileURLToPath(new URL(root.uri))];
    } catch {
      return [];
    }
  });
}

// The folder that a call's relative names are resolved against. The server takes _meta.cwd of the call when it
// is given; otherwise its own workspace.
export function callWorkspaceOf(
  toolArguments: Readonly<Record<string, unknown>>,
  startDirectory: string,
  primaryWorkspace: string,
): string {
  const meta = toolArguments._meta;
  if (typeof meta === 'object' && meta !== null && 'cwd' in meta && typeof meta.cwd === 'string') {
    return resolve(startDirectory, meta.cwd);
  }
  return primaryWorkspace;
}

// The folders where the server may write: the .playwright-mcp folder of every known workspace, of the
// starting folder and of the temporary folder (the server falls back to it), and the --output-dir folders.
export function outputDirectoriesOf(
  workspaces: readonly string[],
  serverArguments: readonly string[],
  startDirectory: string,
  temporaryDirectory: string,
): string[] {
  const folders = [...workspaces, startDirectory, temporaryDirectory].map(outputFolderIn);
  for (const [index, argument] of serverArguments.entries()) {
    if (argument === '--output-dir') {
      const value = serverArguments[index + 1];
      if (value !== undefined) {
        folders.push(resolve(startDirectory, value));
      }
    } else if (argument.startsWith('--output-dir=')) {
      folders.push(resolve(startDirectory, argument.slice('--output-dir='.length)));
    }
  }
  return [...new Set(folders)];
}
