// Workday career sites, such as agiliti.wd5.myworkdayjobs.com/careers.
//
// A Workday site is a JavaScript page with nothing in its HTML, but the page
// loads its roles from a public JSON service on the same host (the "cxs"
// routes). One POST lists twenty roles at a time, newest first, and one GET
// per role returns its full posting. Nothing here needs a key or a login, and
// each site's robots.txt is read before anything else.
//
// A board is named "{host}/{tenant}/{site}" in lowercase, for example
// "agiliti.wd5.myworkdayjobs.com/agiliti/careers". Sites on the shared
// myworkdaysite.com host look like "wd1.myworkdaysite.com/acme/external".
import { robotsAllowed } from './adapters.js';
import { abroadOnly, cleanCompanyName, contractRole, fullTimeRole, fullTimeTitle, inUsOrRemote, isBoardContract, roleFamily, technicalContractTitle, type BoardContractRole, type FullTimeBoard, type FullTimeRole } from './fulltime.js';
import type { BoardRead, Get, StartupRole } from './startups/boards.js';

export interface WorkdayBoard { host: string; tenant: string; site: string }
/** One role from a Workday list. Days is how long ago it was posted, from
 * Workday's "Posted 3 Days Ago", and 31 stands for "30+ Days Ago". */
export interface WorkdayPosting {
  id: string;
  req: string;
  title: string;
  locationsText: string;
  days: number | null;
  externalPath: string;
  url: string;
  /** The worker type Workday lists the role under when it is contract work. */
  contractType: string | null;
  /** True when Workday lists the role as part time. */
  partTime: boolean;
}
export interface WorkdayList { total: number; postings: WorkdayPosting[] }
export interface WorkdayDetail {
  location: string;
  country: string | null;
  remote: boolean;
  postedAt: string | null;
  timeType: string | null;
  description: string;
  company: string | null;
  url: string;
}
export interface WorkdayOptions {
  /** Stop paging once the roles on a page are older than this. */
  maxDays: number;
  maxPages?: number;
  /** Wait between requests to one site, in milliseconds. */
  pauseMs?: number;
}

const JOBS_HOST = /^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/;
const SITE_HOST = /^wd\d+\.myworkdaysite\.com$/;
const NAME = /^[a-z0-9][a-z0-9_-]{0,80}$/;
const LOCALE = /^[a-z]{2}(?:-[a-z]{2})?$/;
const NOT_SITE = new Set(['wday', 'job', 'jobs', 'details', 'apply', 'login', 'userhome', 'favicon.ico', 'robots.txt', 'sitemap.xml', 'refreshfacet', 'assets', 'static', 'recruiting']);
const PAGE_SIZE = 20;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** The Workday board a link points to, or null when it is not one. */
export function parseWorkdayUrl(raw: string): WorkdayBoard | null {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  const host = u.hostname.toLowerCase();
  let parts: string[];
  try { parts = u.pathname.split('/').filter(Boolean).map(p => decodeURIComponent(p).toLowerCase()); } catch { return null; }
  const jobs = JOBS_HOST.exec(host);
  if (!jobs && !SITE_HOST.test(host)) return null;
  let tenant: string | undefined;
  let site: string | undefined;
  if (parts[0] === 'wday' && parts[1] === 'cxs') [tenant, site] = [parts[2], parts[3]];
  else {
    if (LOCALE.test(parts[0] ?? '') && parts[0] !== 'wday') parts = parts.slice(1);
    if (jobs) [tenant, site] = [jobs[1], parts[0]];
    else if (parts[0] === 'recruiting') [tenant, site] = [parts[1], parts[2]];
  }
  if (!tenant || !site || !NAME.test(tenant) || !NAME.test(site) || NOT_SITE.has(site)) return null;
  return { host, tenant, site };
}

export function workdaySlug(b: WorkdayBoard): string { return `${b.host}/${b.tenant}/${b.site}`; }
export function workdayFromSlug(slug: string): WorkdayBoard | null {
  const [host, tenant, site, ...rest] = slug.toLowerCase().split('/');
  if (rest.length || !host || !tenant || !site) return null;
  return parseWorkdayUrl(`https://${host}/wday/cxs/${tenant}/${site}`);
}
/** The public page people open, where every role link starts. */
export function workdayPage(b: WorkdayBoard): string {
  return SITE_HOST.test(b.host) ? `https://${b.host}/recruiting/${b.tenant}/${b.site}` : `https://${b.host}/${b.site}`;
}
export function workdayListUrl(b: WorkdayBoard): string { return `https://${b.host}/wday/cxs/${b.tenant}/${b.site}/jobs`; }
export function workdayDetailUrl(b: WorkdayBoard, externalPath: string): string { return `https://${b.host}/wday/cxs/${b.tenant}/${b.site}${externalPath}`; }

/** Workday boards linked anywhere in a page or a pasted link. */
export function workdayBoardsIn(text: string): WorkdayBoard[] {
  const found = new Map<string, WorkdayBoard>();
  for (const m of text.matchAll(/https?:\/\/(?:[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com|wd\d+\.myworkdaysite\.com)\/[^\s"'<>)\\]*/gi)) {
    const b = parseWorkdayUrl(m[0]);
    if (b) found.set(workdaySlug(b), b);
  }
  return [...found.values()];
}

/** Days since posting from Workday's "Posted Today", "Posted Yesterday",
 * "Posted 3 Days Ago" or "Posted 30+ Days Ago", which counts as 31. Null
 * when it says none of these. */
export function postedDays(text: unknown): number | null {
  const t = String(text ?? '');
  if (/\btoday\b/i.test(t)) return 0;
  if (/\byesterday\b/i.test(t)) return 1;
  const n = /(\d+)(\+?)\s*days?\s+ago/i.exec(t);
  return n ? Number(n[1]) + (n[2] ? 1 : 0) : null;
}

// Workday gives a day, not a time. A role first seen today keeps the time it
// was first seen, and an older one is placed at noon UTC on its day.
function noonOf(day: string, now: string): string {
  const at = `${day}T12:00:00.000Z`;
  return Date.parse(at) > Date.parse(now) ? now : at;
}
export function postedAtFromDays(days: number, now: string): string {
  if (days <= 0) return now;
  return noonOf(new Date(Date.parse(now) - days * 86_400_000).toISOString().slice(0, 10), now);
}
function postedAtFrom(days: number | null, startDate: unknown, now: string): string | null {
  // The relative date is exact up to 29 days. Past that only the start date says when.
  if (days !== null && days < 30) return postedAtFromDays(days, now);
  if (typeof startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) return startDate === now.slice(0, 10) ? now : noonOf(startDate, now);
  return days === null ? null : postedAtFromDays(days, now);
}

// Worker types that mean contract work. Interns, students and new graduates
// are often listed as fixed term too, and they are not contract roles.
const CONTRACT_TYPE = /\bcontract(?:or|ors|s)?\b|\btemporary\b|\btemp\b|\bcontingent\b|\bfreelance\b|\bconsultant\b|\bfixed[- ]term\b/i;
const NOT_CONTRACT_TYPE = /\bintern|\bstudent|\bgraduate|\bapprentice|\bco-?op\b|\bacademic\b|\bmanagement\b/i;
const INTERN_TITLE = /\bintern(?:s|ship|ships)?\b|\bco-?op\b|\bapprentice(?:ship)?\b/i;
interface FacetValue { id: string; descriptor: string; count: number }
function facetValues(facets: unknown, match: (descriptor: string) => boolean): { param: string; value: FacetValue }[] {
  const out: { param: string; value: FacetValue }[] = [];
  for (const f of Array.isArray(facets) ? facets : []) {
    const param = String(f?.facetParameter ?? '');
    // Only facets that sort roles by type, never by place or department.
    if (!/type/i.test(param) || /location|country|region|state|city/i.test(param)) continue;
    for (const v of Array.isArray(f.values) ? f.values : []) {
      const descriptor = String(v?.descriptor ?? '').trim();
      if (typeof v?.id === 'string' && descriptor && Number(v.count ?? 1) > 0 && match(descriptor)) out.push({ param, value: { id: v.id, descriptor, count: Number(v.count ?? 0) } });
    }
  }
  return out.slice(0, 4);
}

function reqOf(row: any, tail: string): string {
  const bullet = Array.isArray(row?.bulletFields) ? String(row.bulletFields[0] ?? '') : '';
  if (/^[A-Za-z0-9][A-Za-z0-9_-]{2,40}$/.test(bullet) && tail.toLowerCase().includes(bullet.toLowerCase())) return bullet;
  const after = tail.includes('_') ? tail.slice(tail.lastIndexOf('_') + 1) : tail;
  return after.replace(/-\d{1,2}$/, '') || tail;
}

function posting(board: WorkdayBoard, row: any): WorkdayPosting | null {
  const externalPath = String(row?.externalPath ?? '');
  const title = String(row?.title ?? '').replace(/\s+/g, ' ').trim();
  if (!externalPath.startsWith('/') || !title) return null;
  const tail = externalPath.split('/').filter(Boolean).pop() ?? externalPath;
  return { id: tail, req: reqOf(row, tail), title, locationsText: String(row.locationsText ?? '').trim(), days: postedDays(row.postedOn), externalPath, url: workdayPage(board) + externalPath, contractType: null, partTime: false };
}

// One request, with two slower tries when the site says "too many requests".
// A fetcher that already waited and retried says so, and is not retried again.
async function ask(get: Get, url: string, init: Parameters<Get>[1], pauseMs: number): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try { return await get(url, init); }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= 2 || !/\b429\b/.test(message) || /after \d+ tr(?:y|ies)/.test(message)) throw error;
      await sleep(pauseMs * (attempt ? 32 : 12));
    }
  }
}

async function checkRobots(board: WorkdayBoard, get: Get): Promise<void> {
  let text = '';
  try { text = await get(`https://${board.host}/robots.txt`); } catch { return; }
  if (!text || /<html/i.test(text)) return;
  // Workday matches site names in any case, so robots.txt is read that way too.
  const lower = text.toLowerCase();
  for (const path of [new URL(workdayListUrl(board)).pathname, new URL(workdayPage(board)).pathname + '/']) {
    if (!robotsAllowed(lower, path)) throw new Error(`The Workday site's robots.txt disallows ${path}.`);
  }
}

/**
 * Lists a site's roles, newest first, until they are older than maxDays.
 * Roles Workday files under a contract worker type, and roles it lists as
 * part time, are looked up through its own filters, so they are marked even
 * when they are older than the pages read.
 */
export async function listWorkday(board: WorkdayBoard, get: Get, options: WorkdayOptions): Promise<WorkdayList> {
  const pauseMs = options.pauseMs ?? 250;
  const maxPages = options.maxPages ?? 50;
  await checkRobots(board, get);
  const page = async (offset: number, appliedFacets: Record<string, string[]>) => {
    const body = await ask(get, workdayListUrl(board), { method: 'POST', body: JSON.stringify({ appliedFacets, limit: PAGE_SIZE, offset, searchText: '' }) }, pauseMs);
    let data: any;
    try { data = JSON.parse(body); } catch { throw new Error('The Workday site did not answer with JSON.'); }
    if (!Array.isArray(data?.jobPostings)) throw new Error('The Workday site did not answer with a job list.');
    return data as { total?: number; jobPostings: any[]; facets?: unknown };
  };
  const postings = new Map<string, WorkdayPosting>();
  const take = (rows: any[]) => rows.map(r => posting(board, r)).filter((p): p is WorkdayPosting => !!p).map(p => {
    const old = postings.get(p.id);
    if (old) return old;
    postings.set(p.id, p);
    return p;
  });
  const first = await page(0, {});
  const total = Number(first.total) || first.jobPostings.length;
  let rows = take(first.jobPostings);
  let offset = first.jobPostings.length;
  for (let pages = 1; offset < total && pages < maxPages && rows.length; pages++) {
    const last = rows[rows.length - 1];
    if (last.days !== null && last.days > options.maxDays) break;
    await sleep(pauseMs);
    const next = await page(offset, {});
    if (!next.jobPostings.length) break;
    rows = take(next.jobPostings);
    offset += next.jobPostings.length;
  }
  // Workday's own filters, one value at a time so each role keeps its type.
  const marks = [
    // Some sites list interns as temporary workers, and an internship is not contract work.
    ...facetValues(first.facets, d => CONTRACT_TYPE.test(d) && !NOT_CONTRACT_TYPE.test(d)).map(f => ({ ...f, mark: (p: WorkdayPosting) => { if (!INTERN_TITLE.test(p.title)) p.contractType = f.value.descriptor; } })),
    ...facetValues(first.facets, d => /\bpart[- ]?time\b/i.test(d)).map(f => ({ ...f, mark: (p: WorkdayPosting) => { p.partTime = true; } })),
  ];
  for (const { param, value, mark } of marks) {
    // Workday gives the total on the first page only.
    let seen = 0;
    let count = value.count;
    for (let pages = 0; pages < 10; pages++) {
      await sleep(pauseMs);
      const next = await page(seen, { [param]: [value.id] });
      if (pages === 0) count = Number(next.total) || count;
      for (const p of take(next.jobPostings)) mark(p);
      seen += next.jobPostings.length;
      if (!next.jobPostings.length || seen >= count) break;
    }
  }
  return { total, postings: [...postings.values()] };
}

/** The full posting for one role. Null when Workday has no posting there. */
export async function workdayDetail(board: WorkdayBoard, get: Get, p: WorkdayPosting, now: string, pauseMs = 250): Promise<WorkdayDetail | null> {
  let data: any;
  try { data = JSON.parse(await ask(get, workdayDetailUrl(board, p.externalPath), undefined, pauseMs)); } catch (error) {
    // A role taken down since the list was read has no posting any more.
    if (error instanceof SyntaxError || /\b(?:400|404|410|422)\b/.test((error as Error).message)) return null;
    throw error;
  }
  const info = data?.jobPostingInfo;
  if (!info) return null;
  const extra: string[] = Array.isArray(info.additionalLocations) ? info.additionalLocations.map((l: unknown) => String(l ?? '').trim()) : [];
  const places = [String(info.location ?? '').trim(), ...extra].filter((v, i, a) => v && a.indexOf(v) === i);
  const location = places.join(' / ') || p.locationsText;
  const country = String(info.jobRequisitionLocation?.country?.descriptor ?? info.country?.descriptor ?? '').trim() || null;
  const us = !!country && /^(?:united states(?: of america)?|usa?)$/i.test(country);
  const url = typeof info.externalUrl === 'string' && info.externalUrl.startsWith('https://') ? info.externalUrl : p.url;
  return {
    location,
    // With other places listed, the country only describes the first one, so
    // it settles the role only when that place is in the United States.
    country: extra.length && !us ? null : country,
    remote: /remote/i.test(String(info.remoteType ?? '')) || remoteText(location),
    postedAt: postedAtFrom(p.days, info.startDate, now),
    timeType: typeof info.timeType === 'string' ? info.timeType : null,
    description: typeof info.jobDescription === 'string' ? info.jobDescription : '',
    company: typeof data.hiringOrganization?.name === 'string' ? companyName(data.hiringOrganization.name) : null,
    url,
  };
}

/** "Agiliti Health, Inc." reads as "Agiliti Health" on a card. Workday often
 * puts an entity number first, as in "100 Salesforce". */
export function companyName(raw: string): string {
  let name = raw.replace(/\s+/g, ' ').trim().replace(/^\d+\s+/, '');
  // "Acme Corp, Inc." has two legal endings.
  for (let i = 0; i < 2; i++) name = name.replace(/,?\s+(?:inc|llc|l\.l\.c|ltd|ltda|limited|corp|corporation|co|plc|l\.p|lp|gmbh|s\.a|s\.r\.l|b\.v|n\.v|pty|ag)\.?$/i, '').trim();
  name = name.replace(/\s+(?:usa|us|u\.s\.?|america|north america|americas)$/i, '').trim();
  return cleanCompanyName(name || raw.trim());
}
function tenantName(board: WorkdayBoard): string {
  return board.tenant.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}
// The hiring entity on a posting is often a local subsidiary, such as
// "Salesforce Tecnologia" for a role in Brazil, so the shortest entity that
// starts with the site's own name is the company. Otherwise the site's name is.
function siteCompany(board: WorkdayBoard, details: Iterable<WorkdayDetail>): string {
  const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
  const names = [...details].map(d => d.company).filter((n): n is string => !!n && key(n).startsWith(key(board.tenant)) && n.split(' ').length <= 3);
  return names.sort((a, b) => a.length - b.length)[0] ?? tenantName(board);
}
const remoteText = (t: string) => /\bremote\b|\bhome[- ]based\b|\bwork from home\b|\bvirtual\b/i.test(t);
function plain(html: string): string {
  return html.replace(/<(?:br|\/p|\/li|\/h\d)[^>]*>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
}
function clip(text: string): string { return text.length <= 160 ? text : text.slice(0, 160).replace(/\s+\S*$/, '') + '…'; }
// The contract feed's own title rule (server/board-feed.ts) is a little wider
// than the full-time one, so contract sources look at more titles.
const mayBeContract = (p: WorkdayPosting) => !!p.contractType || /\bcontract(?:or)?\b|\btemporary\b|\btemp\b|\bfreelance\b|\bfixed[- ]term\b|\bc2h\b/i.test(p.title);

/**
 * Reads a Workday site as a board for the Add a source form and for contract
 * sources. Every role read is listed, and full postings are fetched for the
 * contract ones (and a few others, so the form can show descriptions).
 */
export async function readWorkdayBoard(slug: string, get: Get, now = new Date().toISOString(), pauseMs = 150): Promise<BoardRead> {
  const board = workdayFromSlug(slug);
  if (!board) throw new Error(`"${slug}" is not a Workday site.`);
  // Kept small so the form's check finishes inside its 25 seconds.
  const list = await listWorkday(board, get, { maxDays: 30, maxPages: 10, pauseMs });
  const wanted = list.postings.filter(mayBeContract).slice(0, 10);
  for (const p of list.postings) if (wanted.length < 4 && !wanted.includes(p)) wanted.push(p);
  const details = new Map<string, WorkdayDetail>();
  for (const p of wanted) {
    await sleep(pauseMs);
    const d = await workdayDetail(board, get, p, now, pauseMs);
    if (d) details.set(p.id, d);
  }
  const company = siteCompany(board, details.values());
  const roles: StartupRole[] = list.postings.map(p => {
    const d = details.get(p.id);
    const description = d?.description ?? '';
    return {
      id: `workday:${slug.toLowerCase()}:${p.id}`,
      title: p.title,
      team: null,
      location: d?.location || (/^\d+\s+locations?$/i.test(p.locationsText) ? 'Several locations' : p.locationsText) || 'Not listed',
      remote: d?.remote ?? remoteText(p.locationsText),
      employmentType: p.contractType ?? d?.timeType ?? (p.partTime ? 'Part time' : null),
      postedAt: d?.postedAt ?? (p.days === null ? null : postedAtFromDays(p.days, now)),
      url: d?.url ?? p.url,
      payMin: null, payMax: null, currency: null, payInterval: null,
      summary: clip(plain(description)),
      ...(description ? { description } : {}),
    };
  });
  return { roles, boardName: company, text: '', total: list.total };
}

/** What the collector already knows about a role, so its posting is not fetched again. */
export interface KnownRole { postedAt: string | null; location: string; remote: boolean; url: string; country?: string | null; description?: string; employmentType?: string }

/**
 * Reads a Workday site for both feeds, the way readBoardAll reads the other
 * boards. Full postings are fetched only for roles that pass the title rules
 * and that the last run did not already have, at most maxDetails a run.
 */
export async function readWorkdayAll(board: FullTimeBoard, get: Get, now: string, known: Map<string, KnownRole> = new Map(), options: { keepDays?: number; maxDetails?: number; pauseMs?: number } = {}): Promise<{ fullTime: FullTimeRole[]; contracts: BoardContractRole[] } | null> {
  const wd = workdayFromSlug(board.slug);
  if (!wd) return null;
  const pauseMs = options.pauseMs ?? 250;
  const keepDays = options.keepDays ?? 7;
  let list: WorkdayList;
  try { list = await listWorkday(wd, get, { maxDays: keepDays, pauseMs }); }
  catch (error) {
    if (/\b(?:404|410)\b/.test((error as Error).message)) return null;
    throw error;
  }
  const idOf = (p: WorkdayPosting) => `${board.ats}:${board.slug}:${p.id}`;
  const fullTime = list.postings.filter(p => !p.contractType && !p.partTime && p.days !== null && p.days <= keepDays && roleFamily(p.title) && fullTimeTitle(p.title) && !abroadOnly(p.locationsText));
  const contracts = list.postings.filter(p => (!!p.contractType || isBoardContract(p.title, null)) && technicalContractTitle(p.title) && !abroadOnly(p.locationsText));
  // The list's place is enough when it plainly names the United States.
  // "4 Locations" and places Nautilus cannot place need the full posting.
  const settled = (p: WorkdayPosting) => !/^\d+\s+locations?$/i.test(p.locationsText) && inUsOrRemote(p.locationsText, remoteText(p.locationsText));
  const details = new Map<string, WorkdayDetail>();
  let budget = options.maxDetails ?? 40;
  const lookUp = async (p: WorkdayPosting) => {
    if (known.has(idOf(p)) || details.has(p.id) || budget <= 0) return;
    budget--;
    await sleep(pauseMs);
    const d = await workdayDetail(wd, get, p, now, pauseMs);
    if (d) details.set(p.id, d);
  };
  for (const p of contracts) await lookUp(p);
  for (const p of fullTime) if (!settled(p)) await lookUp(p);
  const company = board.company ?? siteCompany(wd, details.values());

  const ft: FullTimeRole[] = [];
  for (const p of fullTime) {
    const id = idOf(p);
    const old = known.get(id);
    const d = details.get(p.id);
    if (!old && !d && !settled(p)) continue;
    const r = fullTimeRole(board, now, {
      id: p.id, title: p.title,
      location: old?.location ?? d?.location ?? p.locationsText,
      remote: old?.remote ?? d?.remote ?? remoteText(p.locationsText),
      country: old ? undefined : d?.country,
      // A role keeps the date it was first given, since Workday only says how many days ago.
      postedAt: old?.postedAt ?? d?.postedAt ?? postedAtFromDays(p.days!, now),
      url: old?.url ?? d?.url ?? p.url,
      company, employment: d?.timeType ?? null, job: `wd${p.req.toLowerCase()}`,
    });
    if (r) ft.push(r);
  }
  const ct: BoardContractRole[] = [];
  for (const p of contracts) {
    const old = known.get(idOf(p));
    const d = details.get(p.id);
    if (!old && !d) continue;
    const r = contractRole(board, {
      id: p.id, title: p.title,
      location: old?.location ?? d!.location,
      remote: old?.remote ?? d!.remote,
      country: old ? old.country ?? null : d!.country,
      postedAt: old?.postedAt ?? d!.postedAt,
      url: old?.url ?? d!.url,
      employment: p.contractType ?? old?.employmentType ?? d?.timeType ?? null,
      description: old?.description ?? plain(d!.description),
      company,
    });
    if (r) ct.push(r);
  }
  return { fullTime: ft, contracts: ct };
}
