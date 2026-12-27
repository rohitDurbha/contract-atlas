import type { Job } from '../src/types.js';
import type { Collection } from './adapters.js';
import type { SourceConfig } from './sources.js';
import { makeJob, workMode } from './normalize.js';
import { readBoard, type BoardRead, type Get, type StartupRole } from './startups/boards.js';

// Words that mark a role as contract work. Boards that list mostly permanent
// roles say so in the employment type (Ashby "Contract", Lever "Contractor",
// Workable "Temporary") or, when the board has no type field, in the title.
// Placement types such as Temp to Perm, written TempToPerm by some boards, and
// a bare Project, which staffing firms use for fixed project engagements.
const CONTRACT_TYPE = /contract|contractor|temporary|\btemp\b|temp[- ]?to[- ]?(?:perm|hire)|^project(?:[- ]based)?$|freelance|fixed[- ]term|contingent|consultant|seasonal|c2h/i;
const CONTRACT_TITLE = /\bcontract(?:or)?\b|\btemporary\b|\btemp\b|\bfreelance\b|\bfixed[- ]term\b|\bc2h\b|contract[- ]to[- ]hire|\(contract/i;
const PERMANENT_TYPE = /full[- ]?time|part[- ]?time|permanent|intern/i;

/** True when a board role is contract work. A listed type decides first, so a
 * "Full time" role with "contract" in its title (say, "Contract Manager") stays
 * out, and only an untyped role is judged by its title. */
export function isContractRole(role: Pick<StartupRole, 'title' | 'employmentType'>): boolean {
  const type = String(role.employmentType ?? '').trim();
  if (type) {
    if (CONTRACT_TYPE.test(type)) return true;
    if (PERMANENT_TYPE.test(type)) return /contract[- ]to[- ]hire|\bc2h\b/i.test(role.title);
  }
  return CONTRACT_TITLE.test(role.title) && !/\bcontract (?:manager|administrator|specialist|analyst|negotiator|attorney|lawyer|counsel)\b/i.test(role.title);
}

// The feed hides roles typed as permanent, so a contract-to-hire role listed
// as full time is stored under a contract type it can be shown with.
function contractType(role: Pick<StartupRole, 'title' | 'employmentType'>): string {
  const type = String(role.employmentType ?? '').trim();
  if (!type) return 'Contract';
  return PERMANENT_TYPE.test(type) && isContractRole(role) ? 'Contract to hire' : type;
}

function payPeriod(interval: string | null): string | null {
  return interval === 'hour' ? 'hour' : interval === 'year' ? 'year' : interval === 'month' ? 'month' : interval === 'week' ? 'week' : interval === 'day' ? 'day' : null;
}

/** Turns one board role into a feed job, with its full description parsed
 * the same way as every other source. Null when it lacks a title or an https link. */
export function roleJob(source: SourceConfig, role: StartupRole, now: string): Job | null {
  // The role id is "{ats}:{board}:{id}"; the feed id keeps only the last part.
  const sourceJobId = role.id.split(':').slice(2).join(':') || role.id;
  return makeJob(source, {
    sourceJobId,
    title: role.title,
    applyUrl: role.url,
    description: role.description || role.summary,
    location: role.location === 'Not listed' ? '' : role.location,
    workMode: role.remote ? 'Remote' : workMode(role.location),
    employmentType: contractType(role),
    category: role.team ?? '',
    postedAt: role.postedAt,
    payMin: role.payMin,
    payMax: role.payMax,
    payPeriod: payPeriod(role.payInterval),
    currency: role.currency,
  }, now);
}

/** Turns one board read into feed jobs, keeping only contract roles. */
export function boardJobs(source: SourceConfig, read: BoardRead, now: string): Job[] {
  const jobs: Job[] = [];
  for (const role of read.roles) {
    if (!isContractRole(role)) continue;
    const job = roleJob(source, role, now);
    if (job) jobs.push(job);
  }
  return [...new Map(jobs.map(j => [j.id, j])).values()];
}

/** Collects a Board source. The board's public API lists every open role, so
 * the read is complete, and the counts let the refresh tell a real zero from
 * a failed read. */
export async function boardFeed(source: SourceConfig, now: string, get: Get): Promise<Collection> {
  if (!source.ats || !source.board) return { jobs: [], complete: false, status: 'error', message: 'This source has no board system or slug.' };
  const read = await readBoard({ ats: source.ats, board: source.board }, get);
  const jobs = boardJobs(source, read, now);
  const name = source.ats[0].toUpperCase() + source.ats.slice(1);
  return {
    jobs,
    complete: true,
    advertisedCount: jobs.length,
    retrievedCount: jobs.length,
    status: 'healthy',
    message: `${name} public board: ${jobs.length} contract ${jobs.length === 1 ? 'role' : 'roles'} out of ${read.roles.length} open ${read.roles.length === 1 ? 'role' : 'roles'}.`,
  };
}
