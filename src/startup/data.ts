// Shapes and pure helpers for the StartupAtlas tab. Kept apart from the
// component so they can be tested without a browser.
import { rank, type Field } from '../../server/relevance';
import { placeMatches } from '../place';
export interface StartupCompany {
  id: string; name: string; focus: string; location: string; careersUrl?: string;
  fastestRank?: number; tier?: string; breakoutFocus?: string;
  ats: string | null; board: string | null; boardUrl: string | null;
  status: string; message: string | null; roleCount: number; remoteCount: number; checkedAt: string | null;
}
export interface StartupJob {
  id: string; companyId: string; title: string; team: string | null; location: string; remote: boolean;
  employmentType: string | null; postedAt: string | null; firstSeenAt: string; url: string;
  payMin: number | null; payMax: number | null; currency: string | null; payInterval: string | null;
}
export interface StartupOverview { companies: number; withBoards: number; roles: number; remoteRoles: number; newThisWeek: number; updatedAt: string | null }

export type Segment = 'all' | 'fastest' | 'early' | 'growth' | 'scale' | 'large';
export const SEGMENTS: { id: Segment; label: string; tiers?: string[] }[] = [
  { id: 'all', label: 'All startups' },
  { id: 'fastest', label: 'Fastest-growing 32' },
  { id: 'early', label: '1–25 employees', tiers: ['1-10', '11-25'] },
  { id: 'growth', label: '26–100 employees', tiers: ['26-50', '51-100'] },
  { id: 'scale', label: '101–250 employees', tiers: ['101-250'] },
  { id: 'large', label: '250+ employees', tiers: ['250+'] },
];
export function inSegment(c: StartupCompany, segment: Segment): boolean {
  if (segment === 'all') return true;
  if (segment === 'fastest') return c.fastestRank != null;
  return !!c.tier && !!SEGMENTS.find(s => s.id === segment)?.tiers?.includes(c.tier);
}

// Role families read from the title first and the team second, since team
// names differ on every board.
export const FAMILIES = ['Engineering', 'Research', 'Design', 'Product', 'Data', 'Sales', 'Marketing', 'Operations', 'People', 'Finance & Legal', 'Support', 'Other'] as const;
export type Family = (typeof FAMILIES)[number];
const RULES: [Family, RegExp][] = [
  ['Research', /research|scientist|phd|post-?training|pre-?training|alignment|evals?\b/i],
  ['Data', /\bdata\b|analytics|analyst|machine learning engineer.*data/i],
  ['Design', /design|ux\b|ui\b|brand|creative|illustrat/i],
  ['Product', /product manager|product lead|\bpm\b|product owner|program manager|technical program/i],
  ['Engineering', /engineer|developer|swe\b|sre\b|devops|infrastructure|platform|architect|firmware|hardware|technician|machinist|scientist|security|forward deployed|ml\b|ai\b/i],
  ['Sales', /sales|account exec|\bae\b|\bsdr\b|\bbdr\b|business development|partnership|solutions consultant|go-to-market|gtm|deal/i],
  ['Marketing', /marketing|growth|content|community|communications|\bpr\b|social|events|demand gen|brand/i],
  ['Support', /support|success|customer experience|implementation|onboarding|solutions/i],
  ['People', /recruit|talent|people|\bhr\b|human resources|culture/i],
  ['Finance & Legal', /finance|account(ant|ing)|controller|tax|legal|counsel|paralegal|compliance|attorney|lawyer|treasury|fp&a/i],
  ['Operations', /operations|ops\b|supply|logistics|procurement|manufactur|production|facilities|\boffice\b|executive assistant|chief of staff|program|project/i],
];
export function family(job: Pick<StartupJob, 'title' | 'team'>): Family {
  for (const [name, re] of RULES) if (re.test(job.title)) return name;
  for (const [name, re] of RULES) if (job.team && re.test(job.team)) return name;
  return 'Other';
}

/** hours: roles posted or first seen within this many hours, 0 for any time. */
export interface Filters { segment: Segment; companies: string[]; remote: boolean; family: Family | null; withPay: boolean; query: string; hours: number; place: string }
export const POSTED_WINDOWS = [{ hours: 24, label: 'Last 24 hours' }, { hours: 72, label: 'Last 3 days' }, { hours: 168, label: 'Last 7 days' }, { hours: 720, label: 'Last 30 days' }, { hours: 0, label: 'Any time' }] as const;
export const EMPTY_FILTERS: Filters = { segment: 'all', companies: [], remote: false, family: null, withPay: false, query: '', hours: 24, place: '' };
/** The main teams shown as chips; the rest sit in the More categories menu. */
export const CHIP_FAMILIES: Family[] = ['Engineering', 'Research', 'Product', 'Design'];
export type Sort = 'best' | 'newest' | 'company';
/** When a role appeared: its posting date, or when the collector first saw it. */
export const roleTime = (j: Pick<StartupJob, 'postedAt' | 'firstSeenAt'>): string => j.postedAt ?? j.firstSeenAt;

/** Where a search word counts: most in the title, least in the company's description. */
export function jobFields(job: StartupJob, company: StartupCompany | undefined): Field[] {
  return [{ text: job.title, weight: 10 }, { text: job.team, weight: 4 }, { text: company?.name, weight: 3 }, { text: job.location, weight: 3 }, { text: company?.breakoutFocus ?? company?.focus, weight: 1 }];
}
/**
 * The roles left by the filters, ranked by the search when there is one. A
 * word only found in a company's description counts for little, so a search
 * for "ai" lists AI roles, not every role at an AI company.
 */
export function searchJobs(jobs: StartupJob[], companies: Map<string, StartupCompany>, f: Filters, now = Date.now()): { jobs: StartupJob[]; partial: boolean } {
  const since = f.hours ? now - f.hours * 3_600_000 : 0;
  const base = jobs.filter(j => {
    if (since && Date.parse(roleTime(j)) < since) return false;
    const c = companies.get(j.companyId);
    if (!c || !inSegment(c, f.segment)) return false;
    if (f.companies?.length && !f.companies.includes(j.companyId)) return false;
    if (!placeMatches(j.location, f.place ?? '')) return false;
    if (f.remote && !j.remote) return false;
    if (f.withPay && j.payMin == null && j.payMax == null) return false;
    if (f.family && family(j) !== f.family) return false;
    return true;
  });
  // Newest first, so the latest roles lead unless a search ranks them.
  if (!f.query.trim()) return { jobs: [...base].sort((a, b) => Date.parse(roleTime(b)) - Date.parse(roleTime(a))), partial: false };
  const { results, partial } = rank(base, f.query, j => jobFields(j, companies.get(j.companyId)));
  return { jobs: results.map(r => r.item), partial };
}
/** Best match keeps the search's order; without a search it means newest first. */
export function sortJobs(jobs: StartupJob[], sort: Sort, companies: Map<string, StartupCompany>): StartupJob[] {
  const newest = (a: StartupJob, b: StartupJob) => Date.parse(roleTime(b)) - Date.parse(roleTime(a));
  if (sort === 'company') return [...jobs].sort((a, b) => (companies.get(a.companyId)?.name ?? a.companyId).localeCompare(companies.get(b.companyId)?.name ?? b.companyId) || newest(a, b));
  if (sort === 'newest') return [...jobs].sort(newest);
  return jobs;
}
export function filterJobs(jobs: StartupJob[], companies: Map<string, StartupCompany>, f: Filters): StartupJob[] {
  return searchJobs(jobs, companies, f).jobs;
}

export function relative(iso: string | null, now = Date.now()): string {
  if (!iso) return '—';
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`;
  const days = Math.round(minutes / 1440);
  return days < 60 ? `${days}d` : `${Math.round(days / 30)}mo`;
}

function short(n: number): string {
  return n >= 1000 ? `${Math.round(n / 100) / 10}k`.replace('.0k', 'k') : n % 1 ? n.toFixed(2) : String(n);
}
export function payLabel(j: Pick<StartupJob, 'payMin' | 'payMax' | 'currency' | 'payInterval'>): string {
  if (j.payMin == null && j.payMax == null) return '—';
  const symbol = j.currency === 'USD' ? '$' : j.currency === 'EUR' ? '€' : j.currency === 'GBP' ? '£' : j.currency ? `${j.currency} ` : '';
  const range = j.payMin != null && j.payMax != null && j.payMin !== j.payMax ? `${short(j.payMin)}–${short(j.payMax)}` : short((j.payMin ?? j.payMax)!);
  const per = j.payInterval === 'hour' ? '/hr' : j.payInterval === 'month' ? '/mo' : j.payInterval === 'year' ? '/yr' : '';
  return `${symbol}${range}${per}`;
}

// A tiny fuzzy score for the command palette. Every typed character must
// appear in order, and runs of consecutive matches and word starts score higher.
export function fuzzy(text: string, query: string): number {
  const t = text.toLowerCase(), q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return 0;
  let score = 0, ti = 0, run = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    run = found === ti ? run + 1 : 0;
    score += 1 + run * 2 + (found === 0 || /\W/.test(t[found - 1]) ? 3 : 0);
    ti = found + 1;
  }
  return score - t.length * 0.01;
}
