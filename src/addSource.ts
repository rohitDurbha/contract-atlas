// Shapes for the Add a source form, kept apart from the component so the
// wording and request bodies can be tested without a browser.
export interface ProbeCheck { name: string; ok: boolean; detail: string }
export interface ProbeSample { title: string; location: string; employmentType: string; pay: string | null; postedAt: string | null; applyUrl: string; description: string; contract: boolean }
export interface ProbeReport {
  ok: boolean; url: string; message: string;
  source: { id: string; company: string; provider: string; ats?: string; board?: string } | null;
  api: string | null; totalRoles: number; contractRoles: number; describedRoles: number;
  checks: ProbeCheck[]; samples: ProbeSample[];
}
export interface SubmitFields { url: string; company: string; country: string; passcode: string }

export const WORKFLOW_URL = 'https://github.com/rohitdurbha/contract-atlas/actions/workflows/add-source.yml';
const PASSCODE_KEY = 'atlas-source-passcode';

/** The JSON body both endpoints take. Empty optional fields are left out. */
export function submitBody(fields: SubmitFields): string {
  const body: Record<string, string> = { url: fields.url.trim(), passcode: fields.passcode };
  if (fields.company.trim()) body.company = fields.company.trim();
  if (fields.country.trim()) body.country = fields.country.trim();
  return JSON.stringify(body);
}

/** One line under the report heading, with the counts that matter. */
export function reportCounts(r: ProbeReport): string {
  if (!r.totalRoles) return '';
  const contract = r.contractRoles === 1 ? '1 contract role' : `${r.contractRoles} contract roles`;
  return `${r.totalRoles} open ${r.totalRoles === 1 ? 'role' : 'roles'} read, ${contract} for the feed, ${r.describedRoles} with a full description`;
}

/** Where a passing source will come from, in plain words. */
export function sourceLabel(r: ProbeReport): string {
  const s = r.source;
  if (!s) return '';
  if (s.provider === 'Board' && s.ats && s.board) return `${s.ats[0].toUpperCase()}${s.ats.slice(1)} board “${s.board}”`;
  if (s.provider === 'Web') return 'Structured job data on the page';
  if (s.provider === 'WordPress') return 'WP Job Manager board';
  if (s.provider === 'Recipe') return 'Recipe built by the AI source investigator';
  return `${s.provider} portal`;
}

// The passcode is kept for this browser tab only, so it is not typed again
// between a check and an add. Storage can be unavailable, which is fine.
export function savedPasscode(): string {
  try { return sessionStorage.getItem(PASSCODE_KEY) ?? ''; } catch { return ''; }
}
export function savePasscode(value: string): void {
  try { sessionStorage.setItem(PASSCODE_KEY, value); } catch { /* not kept */ }
}

/** True when a failed check is worth handing to the AI investigator. A link
 * that is already a source, or that robots.txt or the address rules out, is not. */
export function canInvestigate(r: Pick<ProbeReport, 'ok' | 'checks'>): boolean {
  return !r.ok && !r.checks.some(c => !c.ok && /Not already a source|robots|Public https link/i.test(c.name));
}
