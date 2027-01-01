// Rippling job boards, such as ats.rippling.com/boom-supersonic/jobs, for the
// Full-time tab and the contract feed.
//
// Rippling's public board service lists a board's open roles in one request,
// but the list has no posting date and no employment type. One more request
// per role returns both, so the collector asks for a role only once, when it
// first looks like a fit, and keeps the answer in data/board-dates.json. The
// careers pages on ats.rippling.com sit behind a bot check, and Nautilus never
// loads them. The board service on api.rippling.com answers without one.
import { readRippling, type Get } from './startups/boards.js';
import { abroadOnly, contractRole, fullTimeRole, isBoardContract, roleFamily, technicalContractTitle, type BoardContractRole, type FullTimeBoard, type FullTimeRole } from './fulltime.js';
export { ripplingSlug } from './fulltime.js';
import type { KnownRole } from './workday.js';

const API = 'https://api.rippling.com/platform/api/ats/v1/board';
export const ripplingListUrl = (slug: string) => `${API}/${encodeURIComponent(slug)}/jobs`;
export const ripplingJobUrl = (slug: string, uuid: string) => `${API}/${encodeURIComponent(slug)}/jobs/${encodeURIComponent(uuid)}`;

/** What one role's own page said, kept so it is asked for only once. */
export interface RoleFacts { at: string | null; type: string | null }
export interface RipplingDetail extends RoleFacts { description: string; company: string | null; location: string | null }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
// "SALARIED_FT" and "Salaried, full-time" both come back, and the second one
// reads well on a card, so it is used when Rippling sends it.
function readable(code: string): string {
  const text = code.trim().replace(/_FT$/i, ', full-time').replace(/_PT$/i, ', part-time').replace(/_/g, ' ').toLowerCase();
  return text.replace(/^./, c => c.toUpperCase());
}
function typeOf(value: unknown): string | null {
  if (!value) return null;
  const v = typeof value === 'string' ? { label: value } : value as { id?: unknown; label?: unknown };
  if (typeof v.id === 'string' && /[a-z]/.test(v.id)) return v.id.trim() || null;
  return typeof v.label === 'string' && v.label.trim() ? readable(v.label) : null;
}
const CONTRACT_TYPE = /contract|temporary|\btemp\b|freelance|consultant/i;
const PART_TIME = /part[- ]?time|\bpt\b|intern/i;

// A board title is often the company with a word about jobs around it, as in
// "Careers at Aalyria" or "D-Wave Quantum Careers", and sometimes a slogan,
// as in "Come Grow With Us!". A slogan gives way to the legal name, such as
// "Boom Technology, Inc.", without its ending.
const GENERIC = /^(?:jobs?|careers?|career search|explore|current|current jobs?|your job search|open jobs?|join our team|home|team)$/i;
const ENDING = /,?\s+(?:inc|llc|l\.l\.c|ltd|corp|corporation|co|plc|lp|pbc)\.?$/i;
function nameLike(text: string): boolean {
  const words = text.split(' ');
  return !!text && words.length <= 5 && !/[?!.]$/.test(text) && !GENERIC.test(text) && !/\b(?:you|your|we|our|us)\b/i.test(text);
}
export function boardCompany(title: unknown, legal: unknown): string | null {
  const t = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim()
    .replace(/^(?:explore\s+)?(?:careers?|jobs?|work|opportunities)\s+(?:at|with)\s+/i, '')
    .replace(/^(?:current\s+)?(?:openings|positions|opportunities)\s+at\s+/i, '')
    .replace(/^join\s+(?:our\s+team\s+)?(?:at\s+)?/i, '')
    .replace(/\s*[-|–:]?\s*(?:join our team|careers? site|careers? page|careers?|jobs?|job board|open jobs?|(?:current |open |our )?(?:openings|positions|opportunities)|hiring)$/i, '')
    .replace(/[!]+$/, '').trim().replace(ENDING, '').replace(ENDING, '').trim() : '';
  if (nameLike(t)) return t;
  const l = typeof legal === 'string' ? legal.replace(/\s+/g, ' ').trim() : '';
  // A legal name can carry the brand, as in 650 Industries, Inc. ("Expo").
  const brand = /\(\s*["“]?([^)"”]+?)["”]?\s*\)$/.exec(l)?.[1]?.trim();
  if (brand && nameLike(brand)) return brand;
  const cleaned = l.replace(ENDING, '').replace(ENDING, '').trim();
  return nameLike(cleaned) ? cleaned : null;
}

/** One role's full posting. Null when Rippling no longer has it. */
export async function ripplingDetail(slug: string, uuid: string, get: Get): Promise<RipplingDetail | null> {
  let data: any;
  try { data = JSON.parse(await get(ripplingJobUrl(slug, uuid))); } catch (error) {
    if (error instanceof SyntaxError || /\b(?:404|410)\b/.test((error as Error).message)) return null;
    throw error;
  }
  if (!data || typeof data !== 'object' || !data.uuid) return null;
  const created = Date.parse(String(data.createdOn ?? ''));
  const parts = data.description && typeof data.description === 'object' ? [data.description.company, data.description.role].filter((t: unknown): t is string => typeof t === 'string') : [];
  const places = Array.isArray(data.workLocations) ? data.workLocations.map((l: unknown) => String(l ?? '').trim()).filter(Boolean) : [];
  const company = boardCompany(data.board?.title, data.companyName ?? data.board?.companyName);
  return {
    at: Number.isFinite(created) ? new Date(created).toISOString() : null,
    type: typeOf(data.employmentType),
    description: parts.join('\n'),
    company,
    location: places.length ? places.join(' · ') : null,
  };
}

/**
 * Reads a Rippling board for both feeds, the way readBoardAll reads the other
 * boards. Roles the title rules rule out are never asked about. For the rest,
 * a role the last run kept, or one whose facts are already in `facts`, costs
 * nothing, and the others are asked about, at most maxDetails a run. New
 * answers are added to `facts`, and `listed` holds every role id the board
 * still lists, so the collector can forget roles that closed. A shared budget
 * spreads the first reading of many new boards over several runs.
 */
export async function readRipplingAll(board: FullTimeBoard, get: Get, now: string, known: Map<string, KnownRole>, facts: Map<string, RoleFacts>, options: { keepDays?: number; maxDetails?: number; pauseMs?: number; shared?: { left: number } } = {}): Promise<{ fullTime: FullTimeRole[]; contracts: BoardContractRole[]; listed: string[]; company?: string } | null> {
  const keepDays = options.keepDays ?? 7;
  const pauseMs = options.pauseMs ?? 300;
  let data: unknown;
  try { data = JSON.parse(await get(ripplingListUrl(board.slug))); } catch (error) {
    if (error instanceof SyntaxError || /\b(?:404|410)\b/.test((error as Error).message)) return null;
    throw error;
  }
  if (!Array.isArray(data) && !Array.isArray((data as any)?.items) && !Array.isArray((data as any)?.results)) return null;
  const roles = readRippling(data, board.slug).roles;
  const cutoff = Date.parse(now) - keepDays * 86_400_000;
  // Full-time keeps entry and mid-level titles, and the contract feed keeps
  // technical titles at any level, so both are asked about here.
  const wanted = roles.filter(r => (roleFamily(r.title) || technicalContractTitle(r.title)) && !abroadOnly(r.location));
  let budget = options.maxDetails ?? 60;
  const details = new Map<string, RipplingDetail>();
  for (const r of wanted) {
    if (known.has(r.id) || facts.has(r.id) || budget <= 0 || (options.shared && options.shared.left <= 0)) continue;
    budget--;
    if (options.shared) options.shared.left--;
    await sleep(pauseMs);
    const d = await ripplingDetail(board.slug, r.id.split(':').pop()!, get);
    if (!d) continue;
    details.set(r.id, d);
    facts.set(r.id, { at: d.at, type: d.type });
  }
  const company = board.company ?? [...details.values()].find(d => d.company)?.company ?? undefined;
  const fullTime: FullTimeRole[] = [];
  const contracts: BoardContractRole[] = [];
  for (const r of wanted) {
    const old = known.get(r.id);
    const fact = facts.get(r.id);
    const d = details.get(r.id);
    const at = old?.postedAt ?? fact?.at ?? null;
    const type = old?.employmentType ?? fact?.type ?? null;
    if (!old && !fact) continue;
    const uuid = r.id.split(':').pop()!;
    // Internships are often typed as temporary work, and they are not contract roles.
    const intern = /\bintern/i.test(`${type ?? ''} ${r.title}`);
    const contract = !intern && ((!!type && CONTRACT_TYPE.test(type)) || isBoardContract(r.title, null));
    if (contract) {
      // A contract role needs its description, which only its own page has.
      if (!old?.description && !d) continue;
      const c = contractRole(board, { id: uuid, title: r.title, location: old?.location ?? d?.location ?? r.location, remote: old?.remote ?? r.remote, country: old?.country ?? null, postedAt: at, url: old?.url ?? r.url, employment: type, description: old?.description ?? plain(d!.description), company });
      if (c) contracts.push(c);
      continue;
    }
    if (!at || Date.parse(at) < cutoff || (type && PART_TIME.test(type))) continue;
    const f = fullTimeRole(board, now, { id: uuid, title: r.title, location: old?.location ?? r.location, remote: old?.remote ?? r.remote, postedAt: at, url: old?.url ?? r.url, company, team: r.team, employment: type });
    if (f) fullTime.push(f);
  }
  return { fullTime, contracts, listed: roles.map(r => r.id), ...(company ? { company } : {}) };
}

function plain(html: string): string {
  return html.replace(/<(?:br|\/p|\/li|\/h\d)[^>]*>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
}
