// Checks a link someone wants to add as a source. It works out which public
// listing the link leads to, reads it once, parses every role the way the
// refresh would, and reports whether the source can join the feed.
import { readFileSync } from 'node:fs';
import { load } from 'cheerio/slim';
import type { Job } from '../src/types.js';
import { collectSource, jobDetailLinks, parseJSONLD, robotsAllowed, describeError, type Collection } from './adapters.js';
import { boardJobs, isContractRole, roleJob } from './board-feed.js';
import { reservedSourceIds, type AddedSource, type SourceConfig } from './sources.js';
import { boardUrl, boardsInHtml, readBoard, type Ats, type Board, type BoardRead, type Get } from './startups/boards.js';
import { readWordPress, wordpressApi } from './wpjm-feed.js';

export interface ProbeCheck { name: string; ok: boolean; detail: string }
export interface ProbeSample {
  title: string;
  location: string;
  employmentType: string;
  pay: string | null;
  postedAt: string | null;
  applyUrl: string;
  description: string;
  contract: boolean;
}
export interface ProbeReport {
  ok: boolean;
  url: string;
  message: string;
  /** The entry that would be written to added-sources.json when ok. */
  source: AddedSource | null;
  /** The public listing the roles were read from. */
  api: string | null;
  totalRoles: number;
  contractRoles: number;
  describedRoles: number;
  checks: ProbeCheck[];
  samples: ProbeSample[];
}
export interface ProbeInput { url: string; company?: string; country?: string }
export interface ProbeDeps {
  get: Get;
  now?: string;
  existing: SourceConfig[];
  /** Ashby, Greenhouse, Lever, Rippling and Workday boards the Full-time collector already reads.
   * Their contract roles already reach the contract feed through Job boards. */
  boardsInUse?: { ats: string; slug: string; company?: string; roles?: number }[];
  /** Reads a source of a built-in provider. Defaults to the refresh's own collector. */
  collect?: (source: SourceConfig, now: string) => Promise<Collection>;
}

const ATS_NAMES: Record<Ats, string> = { ashby: 'Ashby', greenhouse: 'Greenhouse', lever: 'Lever', workable: 'Workable', gem: 'Gem', teamtailor: 'Teamtailor', rippling: 'Rippling', recruitee: 'Recruitee', manatal: 'Manatal', comeet: 'Comeet', workday: 'Workday', site: 'Careers site', yc: 'Y Combinator' };
// These boards list roles without their descriptions, so a missing
// description there is expected rather than a parsing failure.
const NO_DESCRIPTIONS = new Set<Ats>(['workable', 'rippling', 'comeet', 'site', 'yc']);
// Shorter text is a stub such as "See the posting", not a description.
const MIN_DESCRIPTION = 40;

/** Rejects links that are not plain public https addresses. The checker runs
 * on the public site, so it must never be pointed at private hosts. */
export function linkProblem(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return 'That is not a valid link.'; }
  if (url.protocol !== 'https:') return 'Only https links can be added.';
  if (url.username || url.password) return 'Links with a user name or password cannot be added.';
  if (url.port) return 'Links with a custom port cannot be added.';
  const host = url.hostname.toLowerCase();
  if (/^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return 'Use the site name, not an IP address.';
  if (!host.includes('.') || /(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/.test(host)) return 'Only public websites can be added.';
  return null;
}

function slugify(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'source';
}
function uniqueId(base: string, existing: SourceConfig[]): string {
  const taken = new Set([...existing.map(s => s.id), ...reservedSourceIds()]);
  let id = base.length >= 2 ? base : `${base}-source`;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}
function titleCase(slug: string): string {
  return slug.replace(/[-_.]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase()).trim();
}
// Hosts that serve many companies' boards side by side, where another page
// is usually another company. The same-site rule leaves these alone.
const SHARED_HOST = /(^|\.)(jobvite\.com|smartrecruiters\.com|paylocity\.com|ultipro\.com|adp\.com|dayforcehcm\.com|taleo\.net|oraclecloud\.com|successfactors\.(com|eu)|myworkdayjobs\.com|myworkdaysite\.com|applytojob\.com|breezy\.hr|jazzhr\.com|bamboohr\.com|wellfound\.com|linkedin\.com|indeed\.com|dover\.com|magnitglobal\.com|recruitee\.com|workable\.com|ashbyhq\.com|greenhouse\.io|lever\.co|rippling\.com|gem\.com|teamtailor\.com|comeet\.(com|co)|manatal\.com|notion\.site|github\.io|google\.com)$/i;
function sameSite(a: string, b: string): boolean {
  try { return new URL(a).hostname.replace(/^www\./, '').toLowerCase() === new URL(b).hostname.replace(/^www\./, '').toLowerCase(); }
  catch { return false; }
}
function samePage(a: string, b: string): boolean {
  try {
    const x = new URL(a), y = new URL(b);
    const path = (u: URL) => u.pathname.replace(/\/+$/, '').toLowerCase();
    return x.hostname.replace(/^www\./, '') === y.hostname.replace(/^www\./, '') && path(x) === path(y);
  } catch { return false; }
}
function payText(job: Job): string | null {
  if (!job.payMin && !job.payMax) return null;
  const amount = (n: number | null) => n == null ? '' : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
  const range = [job.payMin, job.payMax].filter(n => n != null).map(amount).join(' to ');
  return `${job.currency ?? ''} ${range}${job.payPeriod ? ` per ${job.payPeriod}` : ''}`.trim();
}
function sample(job: Job, contract: boolean): ProbeSample {
  return { title: job.title, location: job.location, employmentType: job.employmentType ?? '', pay: payText(job), postedAt: job.postedAt, applyUrl: job.applyUrl, description: job.description.slice(0, 1500), contract };
}

// Built-in providers that already have readers, recognised by their host.
function knownProvider(url: URL): Pick<AddedSource, 'provider' | 'domain'> | null {
  const host = url.hostname.toLowerCase();
  if (host.endsWith('.talentnet.community')) return { provider: 'TalentNet' };
  if (host.endsWith('.willhire.co') || host === 'directsource.magnitglobal.com') return { provider: 'Magnit' };
  if (host.endsWith('.toptalents.com')) return { provider: 'KellyOCG', domain: host.split('.')[0] };
  if (host.endsWith('.raise.jobs')) return { provider: 'Raise' };
  return null;
}

async function robotsOk(url: URL, get: Get): Promise<boolean> {
  try {
    const text = await get(`${url.origin}/robots.txt`);
    return text.includes('<html') || robotsAllowed(text, url.pathname);
  } catch { return true; }
}

// Short title parts about the listing itself, such as "Explore Jobs" or
// "Current Openings", never name the company.
const GENERIC_PART = /^(?:(?:home|join us|work with us)|(?:(?:explore|search|find|browse|view|see|all|our|current|open|latest)\s+)?(?:jobs?|careers?|job search|job board|openings?|roles|positions|opportunities|vacancies)(?:\s+(?:search|board|list))?|search jobs)$/i;
/** The brand in a site name or title such as "Careers | Acme" or "Nationwide
 * Staffing | Temp Placement | Beacon Hill". Long SEO names put the brand last. */
export function brandName(text: string): string | null {
  const all = text.replace(/\s+/g, ' ').trim().split(/\s+[|·–—-]\s+/).map(p => p.replace(/^(?:careers|jobs)\s+(?:at|@)\s+/i, '').trim()).filter(Boolean);
  const parts = all.filter(p => !GENERIC_PART.test(p));
  if (!parts.length) return null;
  // Long SEO titles end with the brand, counted before generic parts go.
  return all.length > 2 ? parts[parts.length - 1] : parts[0];
}

function pageName(html: string): string | null {
  const $ = load(html);
  const site = $('meta[property="og:site_name"]').attr('content')?.trim();
  return (site && brandName(site)) || brandName($('title').first().text()) || null;
}

/** The boards the Full-time collector reads, from its list in the repo. Empty if the list is missing. */
/** The boards the Full-time collector reads, each with how many of its roles are on the Full-time page now. */
export function fulltimeBoards(path = 'data/fulltime-boards.json', rolesPath = 'data/fulltime.json'): NonNullable<ProbeDeps['boardsInUse']> {
  const counts = new Map<string, number>();
  try {
    for (const r of (JSON.parse(readFileSync(rolesPath, 'utf8')) as { roles?: { ats: string; board: string }[] }).roles ?? []) {
      const key = `${r.ats}:${r.board.toLowerCase()}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  } catch { /* no snapshot yet */ }
  try {
    return ((JSON.parse(readFileSync(path, 'utf8')) as { boards?: { ats: string; slug: string; company?: string }[] }).boards ?? [])
      .map(b => ({ ...b, roles: counts.get(`${b.ats}:${b.slug.toLowerCase()}`) ?? 0 }));
  } catch { return []; }
}

/** Checks one link and reports whether it can be added. Never throws. */
export async function probeSource(input: ProbeInput, deps: ProbeDeps): Promise<ProbeReport> {
  const now = deps.now ?? new Date().toISOString();
  const checks: ProbeCheck[] = [];
  const report = (extra: Partial<ProbeReport> & { message: string }): ProbeReport => ({
    ok: false, url: input.url.trim(), source: null, api: null, totalRoles: 0, contractRoles: 0, describedRoles: 0, checks, samples: [], ...extra,
  });
  const problem = linkProblem(input.url);
  checks.push({ name: 'Public https link', ok: !problem, detail: problem ?? 'The link is a public https address.' });
  if (problem) return report({ message: problem });
  const url = new URL(input.url.trim());
  const country = input.country?.trim() || 'US';

  const duplicate = deps.existing.find(s => samePage(s.url, url.href));
  if (duplicate) {
    checks.push({ name: 'Not already a source', ok: false, detail: `${duplicate.company} already uses this link.` });
    return report({ message: `${duplicate.company} is already in the source directory.` });
  }
  // Another page on a company's own careers site is the same source. Shared
  // board hosts and staffing portals are left to the board checks below.
  if (!knownProvider(url) && !boardsInHtml(url.href).length && !SHARED_HOST.test(url.hostname)) {
    const site = deps.existing.find(s => sameSite(s.url, url.href) && !boardsInHtml(s.url).length);
    if (site) {
      checks.push({ name: 'Not already a source', ok: false, detail: `${site.company} already reads roles from ${url.hostname.replace(/^www\./, '')}.` });
      return report({ message: `${site.company} is already in the source directory, read from another page on the same site.` });
    }
  }

  try {
    // 1. A provider Nautilus already reads, such as a Magnit board.
    const known = knownProvider(url);
    if (known) return await probeKnown(input, url, known, country, deps, now, checks, report);

    // 2. A link straight to a public board, such as jobs.ashbyhq.com/acme.
    let boards: Board[] = boardsInHtml(url.href);
    let html = '';
    let via = 'the link itself';
    if (!boards.length) {
      // 3. A careers page that links to a board or carries JobPosting data.
      const allowed = await robotsOk(url, deps.get);
      checks.push({ name: 'Allowed by robots.txt', ok: allowed, detail: allowed ? 'The site allows automated reading of this page.' : 'The site’s robots.txt disallows automated reading of this page.' });
      if (!allowed) return report({ message: 'The site asks automated tools not to read this page, so it cannot be added.' });
      try { html = await deps.get(url.href); } catch (error) {
        checks.push({ name: 'Page answered', ok: false, detail: describeError(error) });
        return report({ message: `The page did not answer (${describeError(error)}).` });
      }
      checks.push({ name: 'Page answered', ok: true, detail: `The page answered with ${html.length.toLocaleString('en-US')} characters.` });
      boards = boardsInHtml(html);
      if (/recruiteecdn\.com|recruitee\.com/i.test(html) && !boards.some(b => b.ats === 'recruitee')) boards.push({ ats: 'recruitee', board: url.hostname });
      via = 'a link on the page';
    }
    if (boards.length) return await probeBoards(input, url, boards, via, html, country, deps, now, checks, report);
    if (html) {
      // 4 to 6. A provider portal linked from the page, a WordPress job board
      // API, JobPosting data on the page, or JobPosting data on its job pages.
      const found = await detectOnPage(input, url, html, country, deps, now, checks, report);
      if (found) return found;
      // 7. The careers or jobs page this page links to, checked the same way.
      const followed = await followCareerLinks(input, url, html, country, deps, now, checks, report);
      if (followed) return followed;
    }
    checks.push({ name: 'Job listing found', ok: false, detail: 'Neither the page nor the careers links on it lead to a known job board, a WordPress job board, or schema.org JobPosting data.' });
    return report({ message: 'No public job board or structured job data was found at this link or on the careers pages it links to. Try the link to the company’s job board instead.' });
  } catch (error) {
    checks.push({ name: 'Check finished', ok: false, detail: describeError(error) });
    return report({ message: `The check stopped early (${describeError(error)}).` });
  }
}

type Reporter = (extra: Partial<ProbeReport> & { message: string }) => ProbeReport;

async function probeKnown(input: ProbeInput, url: URL, known: Pick<AddedSource, 'provider' | 'domain'>, country: string, deps: ProbeDeps, now: string, checks: ProbeCheck[], report: Reporter): Promise<ProbeReport> {
  const company = input.company?.trim() || titleCase(url.hostname.split('.')[0]);
  const id = uniqueId(slugify(company), deps.existing);
  const config: SourceConfig = { id, company, provider: known.provider, url: url.href, country, domain: known.domain, contractOnly: true };
  checks.push({ name: 'Job listing found', ok: true, detail: `This is a ${known.provider} portal, which Nautilus already reads.` });
  const result = await (deps.collect ?? collectSource)(config, now);
  const readable = result.status === 'healthy' && (result.jobs.length > 0 || result.advertisedCount === 0);
  checks.push({ name: 'Public API answered', ok: readable, detail: result.message });
  if (!readable) return report({ message: `The ${known.provider} portal could not be read (${result.message}).` });
  const described = result.jobs.filter(j => j.description).length;
  checks.push({ name: 'Roles parsed', ok: true, detail: `${result.jobs.length} contract ${result.jobs.length === 1 ? 'role' : 'roles'} with a title and an https link.` });
  checks.push({ name: 'Descriptions parsed', ok: true, detail: `${described} of ${result.jobs.length} roles carry a description.` });
  const source: AddedSource = { id, company, provider: known.provider, url: url.href, country, ...(known.domain ? { domain: known.domain } : {}), addedAt: now };
  return report({
    ok: true, source, api: url.href, totalRoles: result.jobs.length, contractRoles: result.jobs.length, describedRoles: described,
    samples: result.jobs.slice(0, 4).map(j => sample(j, true)),
    message: `${company} can be added. Its ${known.provider} portal lists ${result.jobs.length} contract ${result.jobs.length === 1 ? 'role' : 'roles'}.`,
  });
}

async function probeBoards(input: ProbeInput, url: URL, boards: Board[], via: string, html: string, country: string, deps: ProbeDeps, now: string, checks: ProbeCheck[], report: Reporter): Promise<ProbeReport> {
  const existing = deps.existing.find(s => s.ats && s.board && boards.some(b => b.ats === s.ats && b.board.toLowerCase() === s.board!.toLowerCase()));
  if (existing) {
    checks.push({ name: 'Not already a source', ok: false, detail: `${existing.company} already reads this ${ATS_NAMES[existing.ats!]} board.` });
    return report({ message: `${existing.company} is already in the source directory.` });
  }
  const inUse = deps.boardsInUse?.find(f => boards.some(b => b.ats === f.ats && b.board.toLowerCase() === f.slug.toLowerCase()));
  if (inUse) {
    const name = inUse.company || input.company?.trim() || inUse.slug;
    // Say how many of its roles are on the site now, so a board with nothing
    // that fits the Full-time rules does not look like a missing source.
    const ats = ATS_NAMES[inUse.ats as Ats];
    const now = inUse.roles === undefined ? '' : inUse.roles > 0
      ? ` ${inUse.roles} of its roles ${inUse.roles === 1 ? 'is' : 'are'} on the Full-time page right now.`
      : ' None of its roles fit the Full-time page right now, which lists entry and mid-level roles in the US or remote posted in the last week.';
    checks.push({ name: 'Not already a source', ok: false, detail: `Nautilus already reads this ${ats} board every hour for the Full-time page, and its contract roles already show on Contract.` });
    return report({ message: `${name} is already covered, because Nautilus reads its ${ats} board every hour.${now}` });
  }
  const errors: string[] = [];
  let turnedAway: { ats: Ats; status: string } | null = null;
  let found: { board: Board; read: BoardRead } | null = null;
  for (const board of boards.slice(0, 4)) {
    try {
      const read = await readBoard(board, deps.get);
      if (read.roles.length || !found) found = { board, read };
      if (read.roles.length) break;
    } catch (error) {
      const said = describeError(error);
      errors.push(`${ATS_NAMES[board.ats]} board ${board.board} answered ${said}`);
      const status = /\b(403|429)\b/.exec(said)?.[1];
      if (status && !turnedAway) turnedAway = { ats: board.ats, status };
    }
  }
  const named = boards.slice(0, 4).map(b => `${ATS_NAMES[b.ats]} board ${b.board}`).join(', ');
  checks.push({ name: 'Job listing found', ok: true, detail: `Found ${named} from ${via}.` });
  if (!found && turnedAway) {
    // Workday, for one, turns away requests from cloud servers such as
    // GitHub's. Nautilus does not try to get past bot protection.
    const { ats, status } = turnedAway;
    checks.push({ name: 'Not turned away by the site', ok: false, detail: `${ATS_NAMES[ats]} turned the request away with HTTP ${status}. ${errors.join('; ')}` });
    return report({ message: `${ATS_NAMES[ats]} turned the check away (HTTP ${status}), which usually means its bot protection blocks the servers Nautilus runs on. Nautilus does not try to get around that, so this board cannot be added right now.` });
  }
  if (!found) {
    checks.push({ name: 'Public API answered', ok: false, detail: errors.join('; ') });
    return report({ message: `The board did not answer (${errors.join('; ')}).` });
  }
  const { board, read } = found;
  const api = boardUrl(board);
  // A Workday site is read newest first, so its own total is the open count.
  const open = Math.max(read.total ?? 0, read.roles.length);
  const newest = open > read.roles.length ? ` Nautilus read the newest ${read.roles.length}.` : '';
  checks.push({ name: 'Public API answered', ok: read.roles.length > 0, detail: `${api} listed ${open} open ${open === 1 ? 'role' : 'roles'}.${newest}` });
  if (!read.roles.length) return report({ api, message: `The ${ATS_NAMES[board.ats]} board answered but lists no open roles, so there is nothing to check yet.` });

  const company = (input.company?.trim() || read.boardName?.trim() || (html ? pageName(html) : null) || titleCase(board.board.includes('.') ? board.board.split('.')[0] : board.board)).replace(/\s+/g, ' ');
  const id = uniqueId(slugify(company), deps.existing);
  const config: SourceConfig = { id, company, provider: 'Board', url: url.href, country, contractOnly: true, ats: board.ats, board: board.board };
  const parsed = read.roles.map(role => ({ role, job: roleJob(config, role, now) }));
  const usable = parsed.filter(p => p.job);
  const described = usable.filter(p => p.job!.description.length >= MIN_DESCRIPTION).length;
  const contract = boardJobs(config, read, now);
  checks.push({ name: 'Roles parsed', ok: usable.length > 0, detail: `${usable.length} of ${read.roles.length} roles have a title and an https link.` });
  const expectNone = NO_DESCRIPTIONS.has(board.ats);
  const detail = board.ats === 'workday'
    ? `Workday lists roles without descriptions, so Nautilus opens the posting of every contract role. ${described} of the postings it opened carry a full description.`
    : expectNone && !described ? `${ATS_NAMES[board.ats]} lists roles without descriptions, so cards link to the original posting for the details.` : `${described} of ${usable.length} roles carry a full description, split into headings, paragraphs and lists.`;
  checks.push({ name: 'Descriptions parsed', ok: described > 0 || expectNone, detail });
  checks.push({ name: 'Contract roles', ok: true, detail: contract.length ? `${contract.length} of ${usable.length} roles are contract work. Only these appear in the feed.` : `None of the ${usable.length} roles is contract work right now. The source will show “No open roles” until one is posted.` });
  if (!usable.length) return report({ api, totalRoles: read.roles.length, message: 'The board answered, but none of its roles had a title and an https link.' });
  if (!described && !expectNone) return report({ api, totalRoles: read.roles.length, message: 'The board answered, but no role description could be read.' });

  const source: AddedSource = { id, company, provider: 'Board', url: url.href, country, ats: board.ats, board: board.board, addedAt: now };
  const contractSamples = usable.filter(p => isContractRole(p.role)).slice(0, 4).map(p => sample(p.job!, true));
  const otherSamples = usable.filter(p => !isContractRole(p.role)).slice(0, Math.max(0, 4 - contractSamples.length)).map(p => sample(p.job!, false));
  return report({
    ok: true, source, api, totalRoles: open, contractRoles: contract.length, describedRoles: described,
    samples: [...contractSamples, ...otherSamples],
    message: `${company} can be added. Its ${ATS_NAMES[board.ats]} board lists ${open} open ${open === 1 ? 'role' : 'roles'}, and ${contract.length} ${contract.length === 1 ? 'is' : 'are'} contract work.`,
  });
}

/** Looks for a readable job listing on one fetched page. Null when there is none. */
async function detectOnPage(input: ProbeInput, url: URL, html: string, country: string, deps: ProbeDeps, now: string, checks: ProbeCheck[], report: Reporter): Promise<ProbeReport | null> {
  // A link to a portal of a provider Nautilus already reads.
  const $ = load(html);
  for (const a of $('a[href]').toArray()) {
    let link: URL;
    try { link = new URL($(a).attr('href') ?? '', url); } catch { continue; }
    if (link.protocol !== 'https:') continue;
    const known = knownProvider(link);
    if (known && !deps.existing.some(s => samePage(s.url, link.href))) return await probeKnown(input, link, known, country, deps, now, checks, report);
  }
  if (hasPostings(html)) return probeWeb(input, url, html, country, deps, now, checks, report);
  for (const api of wordpressRoots(html, url)) {
    const wordpress = await probeWordPress(input, url, api, html, country, deps, now, checks, report);
    if (wordpress) return wordpress;
  }
  return await probeDetailPages(input, url, html, country, deps, now, checks, report);
}

/** REST roots worth trying: the one WordPress links from the page, then the
 * site root when the page is clearly WordPress but does not link one. */
function wordpressRoots(html: string, url: URL): string[] {
  const linked = wordpressApi(html, url.href);
  if (linked) return [linked];
  return /\/wp-content\/|\/wp-includes\//.test(html) ? [`${url.origin}/wp-json/`] : [];
}

// Words in a link's address or text that point to the open roles.
const CAREER_LINK = /\b(?:careers?|jobs?|job[- ]search|job[- ]board|openings?|open (?:roles|positions)|opportunities|vacancies|join (?:us|our team)|work (?:with|for) us|search jobs|find (?:a )?jobs?|current openings)\b/i;
const MAX_FOLLOWED = 3;

/** Same-site links that probably lead to the job listing, best first. */
export function careerLinks(html: string, pageUrl: string): string[] {
  const $ = load(html), page = new URL(pageUrl), site = page.hostname.replace(/^www\./, '');
  const scored = new Map<string, number>();
  $('a[href]').each((_, a) => {
    let link: URL;
    try { link = new URL($(a).attr('href') ?? '', page); } catch { return; }
    link.hash = '';
    if (link.protocol !== 'https:' || samePage(link.href, page.href)) return;
    const host = link.hostname.replace(/^www\./, '');
    // The same site, or a jobs or careers subdomain of it.
    if (host !== site && !host.endsWith(`.${site}`) && !site.endsWith(`.${host}`)) return;
    const text = $(a).text().replace(/\s+/g, ' ').trim();
    const path = decodeURIComponent(link.pathname).replace(/[-_/]+/g, ' ');
    let score = 0;
    if (CAREER_LINK.test(text)) score += 2;
    if (CAREER_LINK.test(path) || /^(?:jobs|careers)\./.test(link.hostname)) score += 1;
    if (/\/(?:jobs?|job-details|opportunities)\/[^/?]{5,}/i.test(link.pathname) && !/search/i.test(link.pathname)) score -= 2;
    if (score > 0) scored.set(link.href, Math.max(score, scored.get(link.href) ?? 0));
  });
  return [...scored].sort((a, b) => b[1] - a[1]).map(([href]) => href);
}

/** Follows up to three careers links on the page and checks each one. */
async function followCareerLinks(input: ProbeInput, url: URL, html: string, country: string, deps: ProbeDeps, now: string, checks: ProbeCheck[], report: Reporter): Promise<ProbeReport | null> {
  const links = careerLinks(html, url.href).slice(0, MAX_FOLLOWED);
  for (const href of links) {
    const next = new URL(href);
    const duplicate = deps.existing.find(s => samePage(s.url, next.href));
    if (duplicate) {
      checks.push({ name: 'Not already a source', ok: false, detail: `${duplicate.company} already uses ${next.href}.` });
      return report({ message: `${duplicate.company} is already in the source directory.` });
    }
    if (!(await robotsOk(next, deps.get))) continue;
    let page: string;
    try { page = await deps.get(next.href); } catch { continue; }
    checks.push({ name: 'Followed a careers link', ok: true, detail: `The page links to ${next.href}, which was checked as well.` });
    const boards = boardsInHtml(next.href).length ? boardsInHtml(next.href) : boardsInHtml(page);
    if (boards.length) return await probeBoards(input, next, boards, `the careers page ${next.href}`, page, country, deps, now, checks, report);
    const found = await detectOnPage(input, next, page, country, deps, now, checks, report);
    if (found) return found;
  }
  return null;
}

/** A listing page without data whose job pages carry JobPosting data. The
 * refresh reads those job pages the same way, up to 60 of them. */
async function probeDetailPages(input: ProbeInput, url: URL, html: string, country: string, deps: ProbeDeps, now: string, checks: ProbeCheck[], report: Reporter): Promise<ProbeReport | null> {
  const links = jobDetailLinks(html, url.href);
  if (!links.length) return null;
  const pages: string[] = [];
  for (const link of links.slice(0, 3)) {
    try { pages.push(await deps.get(link)); } catch { /* try the next one */ }
  }
  const withData = pages.filter(hasPostings);
  if (!withData.length) return null;
  const company = input.company?.trim() || pageName(html) || titleCase(url.hostname.replace(/^(www|careers|jobs)\./, '').split('.')[0]);
  const id = uniqueId(slugify(company), deps.existing);
  const config: SourceConfig = { id, company, provider: 'Web', url: url.href, country, contractOnly: true };
  const jobs = withData.flatMap(p => parseJSONLD(config, p, now));
  const described = jobs.filter(j => j.description.length >= MIN_DESCRIPTION).length;
  checks.push({ name: 'Job listing found', ok: true, detail: `The page links to ${links.length} job ${links.length === 1 ? 'page' : 'pages'}, and ${withData.length} of the ${pages.length} checked carry schema.org JobPosting data.` });
  checks.push({ name: 'Public API answered', ok: true, detail: 'There is no board API, so each refresh reads up to 60 of the linked job pages.' });
  checks.push({ name: 'Roles parsed', ok: true, detail: `${jobs.length} of the ${withData.length} sampled job pages are contract roles with a title and an https link.` });
  checks.push({ name: 'Descriptions parsed', ok: !jobs.length || described > 0, detail: `${described} of ${jobs.length} contract roles carry a full description.` });
  const source: AddedSource = { id, company, provider: 'Web', url: url.href, country, addedAt: now };
  return report({
    ok: true, source, api: url.href, totalRoles: withData.length, contractRoles: jobs.length, describedRoles: described,
    samples: jobs.slice(0, 4).map(j => sample(j, true)),
    message: `${company} can be added. Its page links to ${links.length} job ${links.length === 1 ? 'page' : 'pages'} with structured data, which the refresh reads one by one.`,
  });
}

function hasPostings(html: string): boolean {
  return /"@type"\s*:\s*\[?\s*"JobPosting"/.test(html);
}

/** Checks a WP Job Manager site through its REST API. Returns null when the
 * site has no such API, so the page is then judged on its own. */
async function probeWordPress(input: ProbeInput, url: URL, api: string, html: string, country: string, deps: ProbeDeps, now: string, checks: ProbeCheck[], report: Reporter): Promise<ProbeReport | null> {
  const existing = deps.existing.find(s => s.api === api);
  if (existing) {
    checks.push({ name: 'Not already a source', ok: false, detail: `${existing.company} already reads this WordPress job board.` });
    return report({ message: `${existing.company} is already in the source directory.` });
  }
  const company = (input.company?.trim() || pageName(html) || titleCase(url.hostname.replace(/^(www|careers|jobs)\./, '').split('.')[0])).replace(/\s+/g, ' ');
  const id = uniqueId(slugify(company), deps.existing);
  const config: SourceConfig = { id, company, provider: 'WordPress', url: url.href, country, contractOnly: true, api };
  // The check reads the first page only, which keeps it inside the site's
  // time limit. The refresh reads every page.
  let read;
  try { read = await readWordPress(config, api, deps.get, now, 1); } catch { return null; }
  const listings = `${api}wp/v2/job-listings`;
  const typeNames = read.contract.map(t => t.name).join(', ');
  checks.push({ name: 'Job listing found', ok: true, detail: `The site runs WP Job Manager and lists its roles through the public WordPress API at ${listings}.` });
  checks.push({ name: 'Contract job types', ok: read.contract.length > 0, detail: read.contract.length ? `${typeNames} ${read.contract.length === 1 ? 'is' : 'are'} read as contract work. Other job types stay out of the feed.` : `None of the job types (${read.types.map(t => t.name).join(', ') || 'none'}) names contract work.` });
  if (!read.contract.length) return report({ api: listings, message: 'The WordPress job board answered, but none of its job types is contract work.' });
  checks.push({ name: 'Public API answered', ok: true, detail: `${listings} advertises ${read.total} contract ${read.total === 1 ? 'listing' : 'listings'}.` });
  const described = read.jobs.filter(j => j.description.length >= MIN_DESCRIPTION).length;
  checks.push({ name: 'Roles parsed', ok: read.jobs.length > 0 || read.total === 0, detail: `${read.jobs.length} of the first ${read.retrieved} listings are open contract roles with a title and an https link.` });
  checks.push({ name: 'Descriptions parsed', ok: !read.jobs.length || described > 0, detail: `${described} of ${read.jobs.length} roles carry a full description.` });
  if (read.total && !read.jobs.length) return report({ api: listings, totalRoles: read.total, message: 'The WordPress job board answered, but none of its listings could be read as an open contract role.' });
  const source: AddedSource = { id, company, provider: 'WordPress', url: url.href, country, api, addedAt: now };
  return report({
    ok: true, source, api: listings, totalRoles: read.retrieved, contractRoles: read.jobs.length, describedRoles: described,
    samples: read.jobs.slice(0, 4).map(j => sample(j, true)),
    message: `${company} can be added. Its WP Job Manager board lists ${read.total} contract ${read.total === 1 ? 'role' : 'roles'}${read.retrieved < read.total ? `. The check read the first ${read.retrieved}, and the refresh reads them all` : ''}.`,
  });
}

function probeWeb(input: ProbeInput, url: URL, html: string, country: string, deps: ProbeDeps, now: string, checks: ProbeCheck[], report: Reporter): ProbeReport {
  const company = input.company?.trim() || pageName(html) || titleCase(url.hostname.replace(/^(www|careers|jobs)\./, '').split('.')[0]);
  const id = uniqueId(slugify(company), deps.existing);
  const config: SourceConfig = { id, company, provider: 'Web', url: url.href, country, contractOnly: true };
  const postings = (html.match(/"@type"\s*:\s*\[?\s*"JobPosting"/g) ?? []).length;
  if (!postings) {
    checks.push({ name: 'Job listing found', ok: false, detail: 'The page links to no known job board and carries no schema.org JobPosting data.' });
    return report({ message: 'No public job board or structured job data was found on this page. Try the link to the company’s job board instead.' });
  }
  const jobs = parseJSONLD(config, html, now);
  const described = jobs.filter(j => j.description.length >= MIN_DESCRIPTION).length;
  checks.push({ name: 'Job listing found', ok: true, detail: `The page carries ${postings} schema.org JobPosting ${postings === 1 ? 'record' : 'records'}.` });
  checks.push({ name: 'Public API answered', ok: true, detail: 'There is no board API, so the page’s structured data is read on every refresh.' });
  checks.push({ name: 'Roles parsed', ok: jobs.length > 0 || postings > 0, detail: `${jobs.length} of ${postings} postings are contract roles with a title and an https link.` });
  checks.push({ name: 'Descriptions parsed', ok: !jobs.length || described > 0, detail: `${described} of ${jobs.length} contract roles carry a full description.` });
  const source: AddedSource = { id, company, provider: 'Web', url: url.href, country, addedAt: now };
  return report({
    ok: true, source, api: url.href, totalRoles: postings, contractRoles: jobs.length, describedRoles: described,
    samples: jobs.slice(0, 4).map(j => sample(j, true)),
    message: `${company} can be added. The page lists ${postings} ${postings === 1 ? 'posting' : 'postings'} as structured data, and ${jobs.length} ${jobs.length === 1 ? 'is' : 'are'} contract work.`,
  });
}
