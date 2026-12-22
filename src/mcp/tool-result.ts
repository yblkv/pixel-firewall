// The shape of an MCP tool result as the proxy reads it. Only the parts that matter here are named; any
// other field is passed on untouched.
export interface TextContent {
  readonly type: 'text';
  readonly text: string;
}

export interface ImageContent {
  readonly type: 'image';
  readonly data: string;
  readonly mimeType: string;
}

export interface ToolResult {
  readonly content: readonly unknown[];
  readonly isError?: boolean;
}

// A text part, or null when the part is something else.
export function textOfPart(part: unknown): TextContent | null {
  if (typeof part === 'object' && part !== null && 'type' in part && part.type === 'text') {
    if ('text' in part && typeof part.text === 'string') {
      return { type: 'text', text: part.text };
    }
  }
  return null;
}

// An image part, or null when the part is something else.
export function imageOfPart(part: unknown): ImageContent | null {
  if (
    typeof part === 'object' &&
    part !== null &&
    'type' in part &&
    part.type === 'image' &&
    'data' in part &&
    typeof part.data === 'string' &&
    'mimeType' in part &&
    typeof part.mimeType === 'string'
  ) {
    return { type: 'image', data: part.data, mimeType: part.mimeType };
  }
  return null;
}

// The text of every text part, joined with line breaks.
export function allText(result: ToolResult): string {
  return result.content.map((part) => textOfPart(part)?.text ?? '').join('\n');
}
