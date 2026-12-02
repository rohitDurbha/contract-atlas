import type { Job } from './types';
import { FEED_WINDOW_DAYS } from '../server/policy';

const SENIORITY: Record<NonNullable<Job['seniority']>, string> = {
  intern: 'Intern', junior: 'Junior', mid: 'Mid level', senior: 'Senior', lead: 'Lead', principal: 'Principal',
};

// The label shown on a role's tags, or null when the level is not known.
export function seniorityLabel(job: Pick<Job, 'seniority'>): string | null {
  return job.seniority ? SENIORITY[job.seniority] ?? null : null;
}

const simplify = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// The plain title worth showing under the listed one. It is hidden when it
// only repeats the listed title with different case or punctuation.
export function plainTitle(job: Pick<Job, 'title' | 'normalizedTitle'>): string | null {
  const plain = job.normalizedTitle?.trim();
  if (!plain || simplify(plain) === simplify(job.title)) return null;
  return plain;
}

// The hero line on the feed. It reads the window from the shared feed policy,
// so the page cannot promise a shorter or longer range than the feed holds.
export function feedScopeText(days: number = FEED_WINDOW_DAYS): string {
  return `Software engineering, data, AI/ML, and research contract roles posted within the past ${days} days.`;
}
