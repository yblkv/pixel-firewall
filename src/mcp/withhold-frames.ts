// An iframe in an accessibility snapshot starts with "- iframe" and holds its content in the lines below
// it, indented deeper. Frame content that was not checked is replaced by one marker line.
export const FRAME_WITHHELD_MARKER = '<frame content withheld by pixel-firewall (not checked)>';

const IFRAME_NODE_LINE = /^(\s*)- iframe(?:\s|\[|:|$)/;
// A snapshot line always carries a reference such as [ref=e4]. Plain text has none.
const SNAPSHOT_REFERENCE = /\[ref=[a-z0-9]+\]/;

export interface FrameWithholding {
  readonly text: string;
  readonly withheldCount: number;
}

// True when the text looks like an accessibility snapshot (so its iframes can be found).
export function isSnapshotText(text: string): boolean {
  return SNAPSHOT_REFERENCE.test(text);
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

// Replaces the content of every iframe node by the marker line. Nothing else is changed. A snapshot
// without any iframe gives withheldCount 0, and the caller decides what that means.
export function withholdFrameContents(text: string): FrameWithholding {
  const lines = text.split('\n');
  const output: string[] = [];
  let withheldCount = 0;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? '';
    output.push(line);
    const match = IFRAME_NODE_LINE.exec(line);
    if (match === null) {
      continue;
    }
    const iframeIndent = (match[1] ?? '').length;
    withheldCount++;
    // The content is every following line that is blank or indented deeper than the iframe itself.
    let nextIndex = index + 1;
    while (nextIndex < lines.length) {
      const candidate = lines[nextIndex] ?? '';
      if (candidate.trim() !== '' && indentOf(candidate) <= iframeIndent) {
        break;
      }
      nextIndex++;
    }
    output.push(`${' '.repeat(iframeIndent + 2)}- text: ${FRAME_WITHHELD_MARKER}`);
    index = nextIndex - 1;
  }
  return { text: output.join('\n'), withheldCount };
}
