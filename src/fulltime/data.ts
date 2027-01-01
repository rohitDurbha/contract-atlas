// Shapes and pure helpers for the Full-time tab, kept apart from the component
// so they can be tested without a browser.
import { ROLE_FAMILIES, type FullTimeRole, type FullTimeSnapshot, type RoleFamily } from '../../server/fulltime';
import { rank } from '../../server/relevance';
import { placeMatches } from '../place';
export type { FullTimeRole, FullTimeSnapshot, RoleFamily };

export const FAMILIES: RoleFamily[] = [...ROLE_FAMILIES];
export const WINDOWS = [{ hours: 24, label: 'Last 24 hours' }, { hours: 72, label: 'Last 3 days' }, { hours: 168, label: 'Last 7 days' }] as const;
export interface Filters { hours: number; families: RoleFamily[]; remote: boolean; query: string; place: string; companies: string[]; withPay: boolean }
export const DEFAULT_FILTERS: Filters = { hours: 24, families: [], remote: false, query: '', place: '', companies: [], withPay: false };
/** The main role types shown as chips; the rest sit in the More categories menu. */
export const CHIP_FAMILIES: RoleFamily[] = ['Software', 'Data', 'AI/ML', 'Product'];
export type Sort = 'best' | 'newest' | 'company';

// The time window, families, companies, place and remote pick narrow the
// list, then a search ranks what is left by relevance (server/relevance.ts).
export function searchRoles(roles: FullTimeRole[], f: Filters, now = Date.now()): { roles: FullTimeRole[]; partial: boolean } {
  const base = roles.filter(r =>
    now - Date.parse(r.postedAt) <= f.hours * 3_600_000 &&
    (!f.families.length || f.families.includes(r.family)) &&
    (!f.companies?.length || f.companies.includes(r.company)) &&
    placeMatches(r.location, f.place ?? '') &&
    (!f.withPay || !!r.pay) &&
    (!f.remote || r.remote));
  if (!f.query.trim()) return { roles: base, partial: false };
  const { results, partial } = rank(base, f.query, r => [{ text: r.title, weight: 10 }, { text: r.team, weight: 4 }, { text: r.company, weight: 3 }, { text: r.location, weight: 3 }]);
  return { roles: results.map(r => r.item), partial };
}
/** Best match keeps the search's order; without a search it means newest first. */
export function sortRoles(roles: FullTimeRole[], sort: Sort): FullTimeRole[] {
  if (sort === 'company') return [...roles].sort((a, b) => a.company.localeCompare(b.company) || Date.parse(b.postedAt) - Date.parse(a.postedAt));
  if (sort === 'newest') return [...roles].sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt));
  return roles;
}
export function filterRoles(roles: FullTimeRole[], f: Filters, now = Date.now()): FullTimeRole[] {
  return searchRoles(roles, f, now).roles;
}

/** "3 hours ago", "Just now" or "2 days ago". */
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return minutes < 5 ? 'Just now' : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export const ATS_LABEL = { ashby: 'Ashby', greenhouse: 'Greenhouse', lever: 'Lever', workday: 'Workday', rippling: 'Rippling' } as const;

export function familyCounts(roles: FullTimeRole[]): Record<RoleFamily, number> {
  const out = Object.fromEntries(FAMILIES.map(f => [f, 0])) as Record<RoleFamily, number>;
  for (const r of roles) out[r.family]++;
  return out;
}
