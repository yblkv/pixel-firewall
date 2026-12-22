import type { JSONRPCErrorResponse, RequestId } from '@modelcontextprotocol/server';

// The largest nesting depth of a message. A deeper message is refused, so a hostile message cannot make the
// proxy walk it for a long time.
export const MAXIMUM_MESSAGE_DEPTH = 64;

// A key for a request id. The number 1 and the string "1" are different ids, so the key keeps the type.
export function idKeyOf(id: RequestId): string {
  return typeof id === 'number' ? `n:${id}` : `s:${id}`;
}

// True when some value inside the message is nested deeper than the limit. The walk uses a list instead of
// recursion, so a very deep message cannot overflow the stack.
export function isTooDeep(message: unknown, limit: number = MAXIMUM_MESSAGE_DEPTH): boolean {
  const pending: { value: unknown; depth: number }[] = [{ value: message, depth: 1 }];
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    if (entry.depth > limit) {
      return true;
    }
    if (typeof entry.value === 'object' && entry.value !== null) {
      for (const child of Object.values(entry.value)) {
        pending.push({ value: child, depth: entry.depth + 1 });
      }
    }
  }
  return false;
}

// The error that goes back to the requester when its message is refused.
export function refusedResponse(id: RequestId, reason: string): JSONRPCErrorResponse {
  return { jsonrpc: '2.0', id, error: { code: -32000, message: reason } };
}
