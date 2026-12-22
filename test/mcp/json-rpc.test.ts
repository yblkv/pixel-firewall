import { describe, expect, it } from 'vitest';
import {
  idKeyOf,
  isTooDeep,
  MAXIMUM_MESSAGE_DEPTH,
  refusedResponse,
} from '../../src/mcp/json-rpc.js';

describe('idKeyOf', () => {
  it('keeps a number and a string with the same text apart', () => {
    expect(idKeyOf(1)).not.toBe(idKeyOf('1'));
  });
});

describe('isTooDeep', () => {
  it('accepts a message at the limit and refuses one deeper than it', () => {
    let atLimit: unknown = 'leaf';
    for (let depth = 1; depth < MAXIMUM_MESSAGE_DEPTH; depth++) {
      atLimit = { child: atLimit };
    }
    const tooDeep = { child: atLimit };

    expect(isTooDeep(atLimit)).toBe(false);
    expect(isTooDeep(tooDeep)).toBe(true);
  });
});

describe('refusedResponse', () => {
  it('is a JSON-RPC error answer with the same id', () => {
    expect(refusedResponse(7, 'nested too deeply')).toEqual({
      jsonrpc: '2.0',
      id: 7,
      error: { code: -32000, message: 'nested too deeply' },
    });
  });
});
