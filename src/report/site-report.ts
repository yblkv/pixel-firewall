import type { PolicyMode } from '../core/policy.js';
import type { ReviewedFinding } from '../pixels/types.js';
import type { SiteScanResult } from '../site/site-types.js';
import { exitCodeFor } from './report.js';

// Everything the site output shows: the crawl result plus what was written next to it.
export interface SiteReport {
  readonly mode: PolicyMode;
  readonly result: SiteScanResult;
  // X-ray files written for pages with blocked text, in the order the pages were checked.
  readonly xrayFiles: readonly string[];
  // X-rays that were not written, with the reason: a write error, or the limit of 20 files.
  readonly xrayProblems: readonly string[];
}

// Blocked text on any page wins over an unfinished crawl, the same rule as for one page.
export function exitCodeForSite(result: SiteScanResult): number {
  const allFindings: ReviewedFinding[] = result.pages.flatMap((page) => [...page.findings]);
  return exitCodeFor(allFindings, result.isComplete);
}

// The key that groups the same text across pages. It matches the grouping of the crawl, so a group can be
// tied to the blocked findings it came from.
export function groupKeyOf(rule: string, text: string): string {
  return `${rule}\n${text.replace(/\s+/g, ' ').trim()}`;
}
