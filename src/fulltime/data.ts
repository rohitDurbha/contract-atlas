// Shapes and pure helpers for the Full-time tab, kept apart from the component
// so they can be tested without a browser.
import type { FullTimeRole, FullTimeSnapshot, RoleFamily } from '../../server/fulltime';
export type { FullTimeRole, FullTimeSnapshot, RoleFamily };

export const FAMILIES: RoleFamily[] = ['Data', 'Analyst', 'Research', 'AI/ML', 'Software'];
export const WINDOWS = [{ hours: 24, label: 'Last 24 hours' }, { hours: 72, label: 'Last 3 days' }, { hours: 168, label: 'Last 7 days' }] as const;
export interface Filters { hours: number; families: RoleFamily[]; remote: boolean; query: string }
export const DEFAULT_FILTERS: Filters = { hours: 24, families: [], remote: false, query: '' };

export function filterRoles(roles: FullTimeRole[], f: Filters, now = Date.now()): FullTimeRole[] {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  return roles.filter(r =>
    now - Date.parse(r.postedAt) <= f.hours * 3_600_000 &&
    (!f.families.length || f.families.includes(r.family)) &&
    (!f.remote || r.remote) &&
    words.every(w => `${r.title} ${r.company} ${r.location} ${r.team ?? ''}`.toLowerCase().includes(w)));
}

/** "3 hours ago", "Just now" or "2 days ago". */
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return minutes < 5 ? 'Just now' : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export const ATS_LABEL = { ashby: 'Ashby', greenhouse: 'Greenhouse', lever: 'Lever' } as const;

export function familyCounts(roles: FullTimeRole[]): Record<RoleFamily, number> {
  const out = Object.fromEntries(FAMILIES.map(f => [f, 0])) as Record<RoleFamily, number>;
  for (const r of roles) out[r.family]++;
  return out;
}
