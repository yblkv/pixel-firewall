#!/usr/bin/env node
import { runCli } from './run.js';

// process.argv starts with the node binary and the script path; only the rest are arguments.
process.exitCode = await runCli(process.argv.slice(2));
