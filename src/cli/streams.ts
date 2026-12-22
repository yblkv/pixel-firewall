// Anything with a write method. The real process streams fit, and tests pass in-memory sinks.
export interface TextSink {
  write(text: string): unknown;
}

export interface CliStreams {
  readonly stdout: TextSink;
  readonly stderr: TextSink;
  // True when stderr is a terminal, so a progress line can be redrawn in place. Tests leave it out.
  readonly isTerminal?: boolean;
}

export const PROCESS_STREAMS: CliStreams = {
  stdout: process.stdout,
  stderr: process.stderr,
  isTerminal: process.stderr.isTTY === true,
};
