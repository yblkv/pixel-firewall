// Node and browser error codes that mean the connection failed, not that the page is wrong.
const NETWORK_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_SOCKET',
]);

// The browser puts its network failures in the message, for example "net::ERR_CONNECTION_RESET".
const NETWORK_MESSAGE_MARKER = 'net::ERR_';

// Only a network failure is worth a second try. A broken page would fail the same way again.
// The error may be wrapped, so its cause is looked at too.
export function isNetworkError(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > 3) {
    return false;
  }
  if ('code' in error && typeof error.code === 'string' && NETWORK_ERROR_CODES.has(error.code)) {
    return true;
  }
  if (error.message.includes(NETWORK_MESSAGE_MARKER)) {
    return true;
  }
  return isNetworkError(error.cause, depth + 1);
}
