import type { PolicyMode } from '../core/policy.js';
import type { ScanPageResult } from '../scan/scan-types.js';

// Everything the scan command prints about one check. The formatters only lay it out.
export interface ScanReport {
  readonly mode: PolicyMode;
  readonly result: ScanPageResult;
  // Where the X-ray was written, or null when no X-ray was asked for or none was written.
  readonly xrayFile: string | null;
}
