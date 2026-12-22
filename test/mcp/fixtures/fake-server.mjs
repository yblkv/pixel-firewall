// A fake MCP server for the proxy tests. It answers every request with its method name, and exits with
// code 3 when it gets the method "crash". The unused argument only makes its process easy to find.
import { createInterface } from 'node:readline';

const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === 'crash') {
    process.exit(3);
  }
  if (message.id !== undefined && message.method !== undefined) {
    process.stdout.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { echoed: message.method } })}\n`,
    );
  }
});
