import { describe, expect, it } from 'vitest';
import { createSiteProgressReporter } from '../../src/cli/site-progress.js';

class MemorySink {
  text = '';
  write(chunk: string): boolean {
    this.text += chunk;
    return true;
  }
}

const FIRST_PAGE = { checkedCount: 0, queuedCount: 4, currentUrl: 'https://example.com/' };
const SECOND_PAGE = { checkedCount: 1, queuedCount: 3, currentUrl: 'https://example.com/lamps' };

describe('site progress', () => {
  it('writes one line per page when the output is not a terminal, so a log stays readable', () => {
    const sink = new MemorySink();
    const reporter = createSiteProgressReporter(sink, false);
    reporter.update(FIRST_PAGE);
    reporter.update(SECOND_PAGE);
    reporter.finish();
    expect(sink.text).toBe(
      'Checking page 1 (4 waiting): https://example.com/\nChecking page 2 (3 waiting): https://example.com/lamps\n',
    );
  });

  it('redraws one line in a terminal, and ends it with a newline when finished', () => {
    const sink = new MemorySink();
    const reporter = createSiteProgressReporter(sink, true);
    reporter.update(FIRST_PAGE);
    reporter.update(SECOND_PAGE);
    reporter.finish();
    // Each redraw starts with a carriage return and an erase-line code; there is one redraw per update.
    const redraws = sink.text.split('\r\u001b[2K').length - 1;
    expect(redraws).toBe(2);
    expect(sink.text.endsWith('\n')).toBe(true);
  });

  it('writes nothing on finish when no progress line was written', () => {
    const sink = new MemorySink();
    createSiteProgressReporter(sink, true).finish();
    expect(sink.text).toBe('');
  });

  it('shows an address with a control character as escaped text', () => {
    const sink = new MemorySink();
    const reporter = createSiteProgressReporter(sink, false);
    reporter.update({
      checkedCount: 0,
      queuedCount: 0,
      currentUrl: 'https://example.com/\u001b[2J',
    });
    expect(sink.text).not.toContain('\u001b');
  });

  it('cuts a long address without splitting a character in two', () => {
    const sink = new MemorySink();
    const reporter = createSiteProgressReporter(sink, false);
    // 200 copies of an emoji: a cut by UTF-16 units would leave a broken half at the end.
    const longAddress = `https://example.com/${'\u{1F4A1}'.repeat(200)}`;
    reporter.update({ checkedCount: 0, queuedCount: 0, currentUrl: longAddress });
    const shown = sink.text.replace(/^Checking page 1 \(0 waiting\): /, '').replace(/\n$/, '');
    expect(shown).not.toMatch(/[\uD800-\uDBFF]$/);
    expect(shown).not.toMatch(/^[\uDC00-\uDFFF]/);
  });
});
