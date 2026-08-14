import { describe, expect, it } from 'vitest';
import { getRefreshIntervalMs, shouldRefreshNow } from '@/lib/refreshPolicy';

describe('Refresh Discipline Invariants', () => {
  it('does not refresh during SSR or crawl', () => {
    expect(shouldRefreshNow({ isSSR: true, isCrawler: false })).toBe(false);
    expect(shouldRefreshNow({ isSSR: false, isCrawler: true })).toBe(false);
    expect(shouldRefreshNow({ isSSR: false, isCrawler: false })).toBe(true);
  });

  it('refresh frequency respects priority tiers', () => {
    const high = getRefreshIntervalMs('high');
    const medium = getRefreshIntervalMs('medium');
    const low = getRefreshIntervalMs('low');

    expect(high).toBeLessThan(medium);
    expect(medium).toBeLessThan(low);
  });
});

