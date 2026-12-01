// Shapes the /api/trends answer for the charts on the trends page. Kept free
// of React and Recharts so the rules can be tested on their own.
import type { MarketTrends, PayRange } from '../server/trends';

export const TREND_WEEK_OPTIONS = [4, 8, 13] as const;
export const DEFAULT_TREND_WEEKS = 13;
export const TREND_SKILLS = 12;
// Pay bands built from fewer roles than this swing too much to chart.
export const MIN_PAY_ROLES = 3;

export function trendsQuery(weeks: number, category: string): string {
  const params = new URLSearchParams({ weeks: String(weeks), skills: String(TREND_SKILLS) });
  if (category) params.set('category', category);
  return params.toString();
}

const SHORT_DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
export function weekLabel(weekStart: string): string {
  const date = new Date(weekStart + 'T00:00:00Z');
  return Number.isNaN(date.getTime()) ? weekStart : SHORT_DATE.format(date);
}

export interface VolumePoint { week: string; label: string; roles: number; withHourlyPay: number; avgHourlyUsd: number | null }
export function volumeSeries(trends: MarketTrends): VolumePoint[] {
  return trends.volume.map(v => ({ week: v.weekStart, label: weekLabel(v.weekStart), roles: v.roles, withHourlyPay: v.withHourlyPay, avgHourlyUsd: v.avgHourlyUsd }));
}

export type Momentum = 'rising' | 'falling' | 'steady' | 'new';
export interface SkillPoint { name: string; roles: number; sharePct: number; barPct: number; recent: number; prior: number; momentum: Momentum | null }
// Compares the share of roles that mention a skill in the last four weeks
// with its share in the four before, so a busy month does not make every
// skill look like it is rising. A skill is only called rising or cooling when
// it appears in at least four roles across both windows and its share moved
// by a quarter or more.
export function skillMomentum(recent: number, prior: number, recentTotal: number, priorTotal: number): Momentum {
  if (!recentTotal || !priorTotal || recent + prior < 4) return 'steady';
  if (prior === 0) return 'new';
  const ratio = (recent / recentTotal) / (prior / priorTotal);
  return ratio >= 1.25 ? 'rising' : ratio <= 0.8 ? 'falling' : 'steady';
}
// Shorter windows do not reach back over both comparison windows, so they
// carry no momentum label. Bars are scaled to the most requested skill.
export const MOMENTUM_MIN_WEEKS = 8;
export function skillSeries(trends: MarketTrends): SkillPoint[] {
  const top = Math.max(0, ...trends.topSkills.map(s => s.share)), labelled = trends.window.weeks >= MOMENTUM_MIN_WEEKS;
  return trends.topSkills.map(s => ({
    name: s.name, roles: s.roles, sharePct: Math.round(s.share * 1000) / 10, barPct: top ? Math.round(s.share / top * 100) : 0,
    recent: s.recent, prior: s.prior,
    momentum: labelled ? skillMomentum(s.recent, s.prior, trends.skillWindows.recent, trends.skillWindows.prior) : null,
  }));
}

export interface PayPoint { category: string; roles: number; band: [number, number]; median: number; min: number; max: number }
// Hourly pay per category in one currency, as the middle half of listed rates
// (the 25th to 75th percentile) with the median, highest median first.
export function payByCategory(trends: MarketTrends, currency = 'USD'): PayPoint[] {
  return trends.pay.byCategory
    .filter(p => p.currency === currency && p.roles >= MIN_PAY_ROLES)
    .map(p => ({ category: p.category, roles: p.roles, band: [p.p25, p.p75] as [number, number], median: p.median, min: p.min, max: p.max }))
    .sort((a, b) => b.median - a.median || b.roles - a.roles);
}

export function mainPay(trends: MarketTrends, currency = 'USD'): PayRange | null {
  return trends.pay.overall.find(p => p.currency === currency) ?? trends.pay.overall[0] ?? null;
}

export const money = (value: number, currency = 'USD') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(value);
