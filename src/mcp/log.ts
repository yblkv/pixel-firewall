import { appendFileSync, chmodSync, closeSync, openSync } from 'node:fs';
import { escapeTerminalText } from '../report/escape-terminal.js';
import type { PageFindings } from './page-findings.js';

// Where the proxy writes what the person needs to see. stdout belongs to the MCP protocol, so messages go
// to stderr and, when a path is given, to the log file (JSON Lines, rights 0600).
export interface ProxyLog {
  message(text: string): void;
  findings(toolName: string, findings: PageFindings): void;
}

export interface TextSink {
  write(text: string): unknown;
}

// Creates the proxy log. Throws when the log file cannot be created, so the command stops before it starts.
export function createProxyLog(logPath: string | undefined, stderr: TextSink): ProxyLog {
  if (logPath !== undefined) {
    closeSync(openSync(logPath, 'a', 0o600));
    chmodSync(logPath, 0o600);
  }

  const writeRecord = (record: Readonly<Record<string, string>>): void => {
    if (logPath === undefined) {
      return;
    }
    const escapedRecord = Object.fromEntries(
      Object.entries(record).map(([key, value]) => [key, escapeTerminalText(value)]),
    );
    const line = JSON.stringify({ time: new Date().toISOString(), ...escapedRecord });
    try {
      appendFileSync(logPath, `${line}\n`, { mode: 0o600 });
    } catch (error) {
      stderr.write(`pixel-firewall: the log file could not be written: ${String(error)}\n`);
    }
  };

  return {
    message(text: string): void {
      stderr.write(`pixel-firewall: ${escapeTerminalText(text)}\n`);
      writeRecord({ message: text });
    },
    findings(toolName: string, findings: PageFindings): void {
      for (const phrase of findings.blockedPhrases) {
        const rules = findings.blockedRules.join(', ');
        stderr.write(
          `pixel-firewall: hidden text in ${escapeTerminalText(toolName)} (${escapeTerminalText(rules)}): "${escapeTerminalText(phrase)}"\n`,
        );
        writeRecord({ event: 'hidden-text', tool: toolName, rules, text: phrase });
      }
    },
  };
}
