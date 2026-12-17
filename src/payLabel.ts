import type { Job } from './types';

// Roles saved before periods had one name can still say "hourly" or "annually".
const PERIODS: Record<string, string> = { hour: 'hr', hourly: 'hr', day: 'day', daily: 'day', week: 'wk', weekly: 'wk', month: 'mo', monthly: 'mo', year: 'yr', annually: 'yr' };

// The pay line on a contract card, such as "$90–$115 / hr".
export function payText(job: Pick<Job, 'payMin' | 'payMax' | 'payPeriod' | 'currency'>): string {
  if ((!job.payMin && !job.payMax) || !job.currency) return 'Pay not listed';
  const fmt = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: job.currency!, minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
  const range = job.payMin && job.payMax
    ? job.payMin === job.payMax ? fmt(job.payMin) : `${fmt(job.payMin)}–${fmt(job.payMax)}`
    : job.payMin ? `From ${fmt(job.payMin)}` : `Up to ${fmt(job.payMax!)}`;
  return `${range}${job.payPeriod ? ` / ${PERIODS[job.payPeriod.toLowerCase()] ?? job.payPeriod}` : ''}`;
}
