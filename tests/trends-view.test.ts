import { describe, it, expect } from 'vitest';
import { MIN_PAY_ROLES, mainPay, payByCategory, skillBasis, skillMomentum, skillSeries, trendsQuery, volumeSeries, weekLabel } from '../src/trendsView';
import type { MarketTrends } from '../server/trends';

const range = (currency: string, roles: number, p25: number, median: number, p75: number) => ({ currency, roles, min: p25 - 5, p25, median, p75, max: p75 + 5 });
const trends: MarketTrends = {
  window: { from: '2026-09-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z', weeks: 13, category: null, company: null },
  totals: { roles: 20, companies: 4, withHourlyPay: 12, withSkills: 16 },
  skillWindows: { recent: 12, prior: 6 },
  volume: [{ weekStart: '2026-11-23', roles: 9, withHourlyPay: 5, avgHourlyUsd: 72.5 }, { weekStart: '2026-11-30', roles: 2, withHourlyPay: 0, avgHourlyUsd: null }],
  categories: [{ name: 'Engineering & IT', roles: 15, share: 0.75 }],
  topSkills: [{ name: 'Python', roles: 8, share: 0.4, recent: 6, prior: 2 }, { name: 'SQL', roles: 5, share: 0.25, recent: 2, prior: 2 }],
  pay: {
    overall: [range('CAD', 2, 50, 55, 60), range('USD', 10, 50, 70, 90)],
    byCategory: [
      { category: 'Data & Analytics', ...range('USD', 4, 60, 80, 95) },
      { category: 'Engineering & IT', ...range('USD', 6, 45, 65, 85) },
      { category: 'Design', ...range('USD', MIN_PAY_ROLES - 1, 90, 120, 140) },
      { category: 'Engineering & IT', ...range('CAD', 5, 40, 50, 60) },
    ],
  },
  notes: [],
};

describe('trends view', () => {
  it('builds the request with the window, skill count and optional category', () => {
    expect(trendsQuery(8, '')).toBe('weeks=8&skills=12');
    expect(trendsQuery(13, 'Data & Analytics')).toBe('weeks=13&skills=12&category=Data+%26+Analytics');
  });

  it('labels weeks by their Monday in UTC and keeps unknown text', () => {
    expect(weekLabel('2026-11-30')).toBe('Nov 30');
    expect(weekLabel('not a date')).toBe('not a date');
    expect(volumeSeries(trends).map(v => v.label)).toEqual(['Nov 23', 'Nov 30']);
  });

  it('compares skill shares across the two windows, not raw counts', () => {
    // Twice the roles overall, so twice the mentions is steady.
    expect(skillMomentum(8, 4, 100, 50)).toBe('steady');
    expect(skillMomentum(12, 4, 100, 50)).toBe('rising');
    expect(skillMomentum(4, 6, 100, 50)).toBe('falling');
    expect(skillMomentum(4, 0, 100, 50)).toBe('new');
    expect(skillMomentum(2, 1, 100, 50)).toBe('steady');
    expect(skillMomentum(5, 0, 100, 0)).toBe('steady');
    // Python 6 of 12 against 2 of 6 is rising; SQL 2 of 12 against 2 of 6 is cooling.
    expect(skillSeries(trends).map(s => [s.name, s.sharePct, s.barPct, s.momentum])).toEqual([['Python', 40, 100, 'rising'], ['SQL', 25, 63, 'falling']]);
  });

  it('leaves out momentum when the window is shorter than both comparison windows', () => {
    const short = { ...trends, window: { ...trends.window, weeks: 4 } };
    expect(skillSeries(short).every(s => s.momentum === null)).toBe(true);
  });

  it('charts pay per category in one currency, highest median first, skipping thin samples', () => {
    expect(payByCategory(trends)).toEqual([
      { category: 'Data & Analytics', roles: 4, band: [60, 95], median: 80, min: 55, max: 100 },
      { category: 'Engineering & IT', roles: 6, band: [45, 85], median: 65, min: 40, max: 90 },
    ]);
    expect(payByCategory(trends, 'CAD').map(p => p.category)).toEqual(['Engineering & IT']);
    expect(mainPay(trends)?.currency).toBe('USD');
    expect(mainPay({ ...trends, pay: { overall: [], byCategory: [] } })).toBeNull();
  });
});

describe('skill basis sentence', () => {
  it('names how many roles the skill shares are read over', () => {
    expect(skillBasis(trends)).toBe('Share of the 16 roles that list skills (out of 20 posted) that mention each skill. The other roles come from boards that list no skills.');
    expect(skillBasis({ ...trends, totals: { ...trends.totals, withSkills: 20 } })).toBe('Share of roles that mention each skill.');
    expect(skillBasis({ ...trends, totals: { ...trends.totals, roles: 0, withSkills: 0 } })).toBe('No roles were posted in this window.');
  });
});
