import type {
  IncompleteReason,
  RobotsStatus,
  SiteScanResult,
  SkipReason,
} from '../site/site-types.js';
import { showText } from './show-text.js';
import { groupKeyOf, type SiteReport } from './site-report.js';

// How many page addresses are listed under one group. The rest is counted, so a footer on 200 pages
// does not fill the screen; --json lists all of them.
const SHOWN_PAGE_ADDRESSES = 3;

const SKIP_REASON_TEXT: Readonly<Record<SkipReason, string>> = {
  robots: 'forbidden by robots.txt',
  file: 'a link to a local file',
  action: 'a link that changes the site, such as log out or delete',
  'other-site': 'a link to another site',
  'unsafe-scheme': 'not a web address',
  credentials: 'the address has a login and password',
  invalid: 'not a valid address',
  limit: 'over the page limit',
  duplicate: 'the same page was checked already',
  interrupted: 'the crawl was stopped before it ended',
};

const INCOMPLETE_REASON_TEXT: Readonly<Record<IncompleteReason, string>> = {
  'max-pages': 'the page limit was reached',
  'time-limit': 'the time limit was reached',
  aborted: 'the crawl was stopped by the user',
  'rate-limited': 'the site asked to slow down (HTTP 429 or 503)',
  'too-many-failures': 'five pages failed in a row',
  'failed-pages': 'some pages could not be checked',
  'incomplete-pages': 'some pages were not fully checked',
  'blocked-by-robots': 'some addresses are forbidden by robots.txt',
  'limit-reached': 'some addresses were over the page limit',
};

const ROBOTS_STATUS_TEXT: Readonly<Record<RobotsStatus, string>> = {
  ignored: 'ignored (--ignore-robots)',
  'not-applicable': 'not used for a local file',
  'not-loaded': 'not loaded, because the crawl stopped first',
  missing: 'none found',
  read: 'read',
  unavailable: 'could not be read',
};

// The keys of the blocked findings across the pages, so a group can be shown as blocked.
function blockedKeysOf(result: SiteScanResult): Set<string> {
  const keys = new Set<string>();
  for (const page of result.pages) {
    for (const entry of page.findings) {
      if (entry.decision.action === 'block') {
        keys.add(groupKeyOf(entry.finding.rule, entry.finding.text));
      }
    }
  }
  return keys;
}

function countBlockedFindings(result: SiteScanResult): number {
  return result.pages.reduce(
    (total, page) =>
      total + page.findings.filter((entry) => entry.decision.action === 'block').length,
    0,
  );
}

function describePageList(pageUrls: readonly string[]): string {
  const shown = pageUrls.slice(0, SHOWN_PAGE_ADDRESSES).map(showText).join(', ');
  const hiddenCount = pageUrls.length - SHOWN_PAGE_ADDRESSES;
  return hiddenCount > 0 ? `${shown}, and ${hiddenCount} more` : shown;
}

// Lines for the blocked groups: the text, the rule and the first pages it was found on.
function blockedSection(result: SiteScanResult, blockedKeys: ReadonlySet<string>): string[] {
  const blockedGroups = result.groups.filter((group) =>
    blockedKeys.has(groupKeyOf(group.rule, group.text)),
  );
  if (blockedGroups.length === 0) {
    return ['No blocked hidden text found on the checked pages.'];
  }
  const pageCount = new Set(blockedGroups.flatMap((group) => group.pageUrls)).size;
  const lines = [
    `Blocked hidden text: ${countBlockedFindings(result)} in ${blockedGroups.length} group(s), on ${pageCount} page(s).`,
  ];
  blockedGroups.forEach((group, index) => {
    lines.push(`${index + 1}. rule: ${showText(group.rule)}`);
    lines.push(`   text: "${showText(group.text)}"`);
    lines.push(`   on ${group.pageUrls.length} page(s): ${describePageList(group.pageUrls)}`);
  });
  return lines;
}

// Pages that were checked, but not fully, or not at all. Each one says why.
function pagesNotFullySection(result: SiteScanResult): string[] {
  const pagesNotFully = result.pages.filter((page) => page.status !== 'scanned');
  if (pagesNotFully.length === 0) {
    return [];
  }
  return [
    'Pages not fully checked:',
    ...pagesNotFully.map(
      (page) =>
        `  - ${showText(page.finalUrl)} (${page.status}): ${showText(page.reason ?? 'no reason given')}`,
    ),
  ];
}

// Addresses that were not checked, counted by reason, and the crawl-level reasons for the stop.
function notCheckedSection(result: SiteScanResult): string[] {
  const lines: string[] = [];
  const skippedCountByReason = new Map<SkipReason, number>();
  for (const skippedAddress of result.skipped) {
    skippedCountByReason.set(
      skippedAddress.reason,
      (skippedCountByReason.get(skippedAddress.reason) ?? 0) + 1,
    );
  }
  for (const [reason, count] of skippedCountByReason) {
    lines.push(`  - ${count} address(es): ${SKIP_REASON_TEXT[reason]}`);
  }
  if (result.counts.uncheckedKnown > 0) {
    lines.push(`  - ${result.counts.uncheckedKnown} known page(s) were not reached`);
  }
  if (lines.length === 0 && result.incompleteReasons.length === 0) {
    return [];
  }
  return [
    'Not checked:',
    ...lines,
    ...result.incompleteReasons.map((reason) => `  - crawl: ${INCOMPLETE_REASON_TEXT[reason]}`),
  ];
}

function verdictLine(report: SiteReport): string {
  const { result } = report;
  if (countBlockedFindings(result) > 0) {
    return 'Result: BLOCKED. Hidden text that an AI model would read was found.';
  }
  if (!result.isComplete) {
    return 'Result: the check did not finish, so the site is not known to be clean.';
  }
  return 'Result: no blocked hidden text, and the check finished.';
}

// Plain text for the terminal. The blocked groups come first, then what was not checked, then the X-rays.
export function formatSiteHuman(report: SiteReport): string {
  const { result } = report;
  const blockedKeys = blockedKeysOf(result);
  const harmlessGroupCount = result.groups.filter(
    (group) => !blockedKeys.has(groupKeyOf(group.rule, group.text)),
  ).length;
  const scannedCount = result.counts.scanned;
  const lines: string[] = [
    `Site: ${showText(result.siteOrigin)}`,
    `Start: ${showText(result.startUrl)}`,
    `Pages: ${scannedCount} checked fully, ${result.counts.incomplete} incomplete, ${result.counts.failed} failed.`,
    `Time: ${(result.elapsedMilliseconds / 1000).toFixed(1)} s. robots.txt: ${ROBOTS_STATUS_TEXT[result.robotsStatus]}.`,
    '',
    ...blockedSection(result, blockedKeys),
  ];
  if (harmlessGroupCount > 0) {
    lines.push(
      `${harmlessGroupCount} other hidden text group(s) look harmless. Use --json to list them all.`,
    );
  }
  const notFully = pagesNotFullySection(result);
  if (notFully.length > 0) {
    lines.push('', ...notFully);
  }
  const notChecked = notCheckedSection(result);
  if (notChecked.length > 0) {
    lines.push('', ...notChecked);
  }
  for (const warning of result.warnings) {
    lines.push(`Warning: ${showText(warning)}`);
  }
  if (report.xrayFiles.length > 0 || report.xrayProblems.length > 0) {
    lines.push('');
  }
  for (const xrayFile of report.xrayFiles) {
    lines.push(`X-ray: ${showText(xrayFile)}`);
  }
  for (const problem of report.xrayProblems) {
    lines.push(`X-ray not written: ${showText(problem)}`);
  }
  lines.push('', verdictLine(report));
  return `${lines.join('\n')}\n`;
}
