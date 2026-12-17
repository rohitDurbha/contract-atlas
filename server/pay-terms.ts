// Sources spell pay periods many ways and sometimes list a rate under the
// wrong one, such as $23 "per year". This gives each period one name and
// corrects a period only when the figures leave no doubt.
export type PayPeriod = 'hour' | 'day' | 'week' | 'month' | 'year';
export interface PayTerms { min: number | null; max: number | null; period: PayPeriod | null }

// Currencies close enough in scale for the limits below to hold.
const COMPARABLE = new Set(['USD', 'CAD', 'EUR', 'GBP', 'AUD', 'CHF']);
const MAX_HOURLY = 500;
const MIN_YEARLY = 15_000;
// A minimum this many times below the maximum is a placeholder or a typo.
const PLACEHOLDER_RATIO = 20;

export function payPeriodName(value: unknown): PayPeriod | null {
  const v = String(value ?? '').toLowerCase();
  if (/hour|\bhr\b/.test(v)) return 'hour';
  if (/year|annual/.test(v)) return 'year';
  if (/month/.test(v)) return 'month';
  if (/week/.test(v)) return 'week';
  if (/day|daily/.test(v)) return 'day';
  return null;
}

export function payTerms(min: number | null, max: number | null, periodText: unknown, currency: string | null | undefined): PayTerms {
  const period = payPeriodName(periodText);
  const top = max ?? min;
  if (top == null || !currency || !COMPARABLE.has(currency)) return { min, max, period };
  const low = min != null && max != null && min * PLACEHOLDER_RATIO < max ? null : min;
  const unreadable: PayTerms = { min: null, max: null, period: null };
  if (period === 'hour' && top > MAX_HOURLY) return top >= MIN_YEARLY ? { min: low, max, period: 'year' } : unreadable;
  if ((period === 'week' || period === 'month') && top <= 100) return { min: low, max, period: 'hour' };
  // Between 100 and 1,000 a "yearly" figure could be a rate or a salary in thousands.
  if (period === 'year' && top < 1000) return top <= 100 ? { min: low, max, period: 'hour' } : unreadable;
  return { min: low, max, period };
}
