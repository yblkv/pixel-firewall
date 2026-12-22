#!/usr/bin/env node
import { createProgram } from './program.js';

// Unexpected errors are printed as one line without a stack trace. Commander handles its own errors
// (such as unknown options) and exits by itself.
try {
  await createProgram().parseAsync(process.argv);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`pixel-firewall: ${message}\n`);
  process.exitCode = 1;
}
