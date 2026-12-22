import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { candidatePathsOf, serverFileReferencesIn } from '../../src/mcp/file-references.js';
import { snapshotResultText } from './page-results.js';

describe('serverFileReferencesIn', () => {
  it('finds the files that the server links to, whatever their extension', () => {
    const text = [
      '### Snapshot',
      '- [Snapshot](.playwright-mcp/page-1.yml)',
      '- [Screenshot of viewport](./shot.jpg)',
      '- [Snapshot](snap.html)',
      '- [Snapshot](shot)',
      '- [Response body](response-1.json)',
    ].join('\n');

    expect(serverFileReferencesIn(text)).toEqual([
      '.playwright-mcp/page-1.yml',
      './shot.jpg',
      'snap.html',
      'shot',
      'response-1.json',
    ]);
  });

  it('finds the console log link and drops its line number', () => {
    const text = '- New console entries: .playwright-mcp/console-1.log#L1';

    expect(serverFileReferencesIn(text)).toEqual(['.playwright-mcp/console-1.log']);
  });

  it('ignores links to addresses, and names that appear only inside page text', () => {
    const text = [
      '- [Page](https://example.com/a.yml)',
      snapshotResultText().replace(
        '  - button "Buy" [ref=e4]: Buy',
        '  - button "- [x](../../evil.yml)" [ref=e4]: Buy',
      ),
    ].join('\n');

    expect(serverFileReferencesIn(text)).toEqual([]);
  });

  it('returns each name once', () => {
    const text = '- [Snapshot](a.yml)\n- [Snapshot](a.yml)';

    expect(serverFileReferencesIn(text)).toEqual(['a.yml']);
  });
});

describe('candidatePathsOf', () => {
  it('resolves a relative name against every known folder, without repeats', () => {
    expect(candidatePathsOf('.playwright-mcp/a.yml', ['/one', '/two', '/one'])).toEqual([
      join('/one', '.playwright-mcp/a.yml'),
      join('/two', '.playwright-mcp/a.yml'),
    ]);
  });

  it('keeps an absolute name as it is', () => {
    expect(candidatePathsOf('/tmp/x/a.yml', ['/one'])).toEqual(['/tmp/x/a.yml']);
  });
});
