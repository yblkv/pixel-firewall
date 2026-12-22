import type { FindingGroup, SitePageRecord } from './site-types.js';

// Groups the findings of all pages by rule and text. The same hidden text on many pages, such as one in a
// footer or a menu, is then one group with the list of pages, not one finding per page.
export function groupFindingsAcrossPages(pages: readonly SitePageRecord[]): FindingGroup[] {
  const groupsByKey = new Map<string, { rule: string; text: string; pageUrls: string[] }>();
  for (const page of pages) {
    for (const reviewedFinding of page.findings) {
      const rule = reviewedFinding.finding.rule;
      // Whitespace is collapsed, so the same text that wraps differently on two pages is one group.
      const text = reviewedFinding.finding.text.replace(/\s+/g, ' ').trim();
      // A line break cannot be part of a rule name, so it separates the rule from the text.
      const key = `${rule}\n${text}`;
      const group = groupsByKey.get(key) ?? { rule, text, pageUrls: [] };
      if (!group.pageUrls.includes(page.finalUrl)) {
        group.pageUrls.push(page.finalUrl);
      }
      groupsByKey.set(key, group);
    }
  }
  return [...groupsByKey.values()];
}
