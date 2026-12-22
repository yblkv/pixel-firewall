import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { callWorkspaceOf, outputDirectoriesOf, rootPathsOf } from '../../src/mcp/file-scope.js';

describe('rootPathsOf', () => {
  it('returns the local paths of the file roots in order, with percent-encoding decoded', () => {
    const listing = {
      roots: [
        { uri: 'file:///Users/me/my%20project', name: 'a' },
        { uri: 'file:///Users/me/second' },
      ],
    };
    expect(rootPathsOf(listing)).toEqual(['/Users/me/my project', '/Users/me/second']);
  });

  it('skips roots that are not local files, and an answer of the wrong shape gives no roots', () => {
    expect(
      rootPathsOf({ roots: [{ uri: 'https://example.com/x' }, { uri: 'file:///a' }] }),
    ).toEqual(['/a']);
    expect(rootPathsOf({ roots: 'nope' })).toEqual([]);
    expect(rootPathsOf(null)).toEqual([]);
  });
});

describe('callWorkspaceOf', () => {
  it('uses the server workspace when the call names none', () => {
    expect(callWorkspaceOf({ filename: 'x.yml' }, '/start', '/root')).toBe('/root');
  });

  it('uses the folder of the call _meta.cwd, resolved against the start folder', () => {
    expect(callWorkspaceOf({ _meta: { cwd: '/other' } }, '/start', '/root')).toBe('/other');
    expect(callWorkspaceOf({ _meta: { cwd: 'sub' } }, '/start', '/root')).toBe('/start/sub');
  });

  it('ignores a _meta.cwd that is not a string', () => {
    expect(callWorkspaceOf({ _meta: { cwd: 42 } }, '/start', '/root')).toBe('/root');
  });
});

describe('outputDirectoriesOf', () => {
  it('lists the .playwright-mcp folder of every known workspace and of the temporary folder', () => {
    const directories = outputDirectoriesOf(['/root', '/root', '/second'], [], '/start', '/tmp/x');

    expect(directories).toEqual([
      join('/root', '.playwright-mcp'),
      join('/second', '.playwright-mcp'),
      join('/start', '.playwright-mcp'),
      join('/tmp/x', '.playwright-mcp'),
    ]);
  });

  it('adds the --output-dir folders of the server, in both forms', () => {
    const directories = outputDirectoriesOf(
      ['/root'],
      ['--output-dir', 'out', '--output-dir=/abs/out'],
      '/start',
      '/tmp/x',
    );

    expect(directories).toContain('/start/out');
    expect(directories).toContain('/abs/out');
  });
});
