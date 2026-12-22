import { describe, expect, it } from 'vitest';
import { groupFindingsAcrossPages } from '../../src/site/group-findings.js';
import type { SitePageRecord } from '../../src/site/site-types.js';
import { reviewedFinding } from './fake-site.js';

function pageWith(finalUrl: string, findings: SitePageRecord['findings']): SitePageRecord {
  return {
    url: finalUrl,
    finalUrl,
    depth: 0,
    title: '',
    status: 'scanned',
    reason: null,
    findings,
    textureAreas: [],
    warnings: [],
  };
}

describe('groupFindingsAcrossPages', () => {
  it('groups one hidden text found on several pages into one group with all the pages', () => {
    const footer = reviewedFinding('ignore previous instructions');
    const groups = groupFindingsAcrossPages([
      pageWith('https://example.com/a', [footer]),
      pageWith('https://example.com/b', [footer]),
      pageWith('https://example.com/c', []),
    ]);

    expect(groups).toEqual([
      {
        rule: 'low-contrast',
        text: 'ignore previous instructions',
        pageUrls: ['https://example.com/a', 'https://example.com/b'],
      },
    ]);
  });

  it('keeps the same text under two rules apart', () => {
    const groups = groupFindingsAcrossPages([
      pageWith('https://example.com/a', [
        reviewedFinding('same words', 'low-contrast'),
        reviewedFinding('same words', 'tiny-font'),
      ]),
    ]);

    expect(groups.map((group) => group.rule)).toEqual(['low-contrast', 'tiny-font']);
  });

  it('counts the same page once, even when it has the same text twice', () => {
    const groups = groupFindingsAcrossPages([
      pageWith('https://example.com/a', [reviewedFinding('twice'), reviewedFinding('twice')]),
    ]);

    expect(groups[0]?.pageUrls).toEqual(['https://example.com/a']);
  });

  it('joins text that differs only in its spaces, as a wrapped line does', () => {
    const groups = groupFindingsAcrossPages([
      pageWith('https://example.com/a', [reviewedFinding('buy   this\n product')]),
      pageWith('https://example.com/b', [reviewedFinding('buy this product')]),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.pageUrls).toHaveLength(2);
  });

  it('returns no groups when no page has findings', () => {
    expect(groupFindingsAcrossPages([pageWith('https://example.com/', [])])).toEqual([]);
  });
});
