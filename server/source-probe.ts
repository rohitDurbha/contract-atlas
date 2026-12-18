// Checks a link someone wants to add as a source. It works out which public
// listing the link leads to, reads it once, parses every role the way the
// refresh would, and reports whether the source can join the feed.
import { load } from 'cheerio/slim';
import type { Job } from '../src/types.js';
import { collectSource, parseJSONLD, robotsAllowed, describeError, type Collection } from './adapters.js';
import { boardJobs, isContractRole, roleJob } from './board-feed.js';
import { reservedSourceIds, type AddedSource, type SourceConfig } from './sources.js';
import { boardUrl, boardsInHtml, readBoard, type Ats, type Board, type BoardRead, type Get } from './startups/boards.js';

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
  /** Reads a source of a built-in provider. Defaults to the refresh's own collector. */
  collect?: (source: SourceConfig, now: string) => Promise<Collection>;
}

const ATS_NAMES: Record<Ats, string> = { ashby: 'Ashby', greenhouse: 'Greenhouse', lever: 'Lever', workable: 'Workable', gem: 'Gem', teamtailor: 'Teamtailor', rippling: 'Rippling', recruitee: 'Recruitee', manatal: 'Manatal', comeet: 'Comeet', site: 'Careers site', yc: 'Y Combinator' };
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

function pageName(html: string): string | null {
  const $ = load(html);
  const site = $('meta[property="og:site_name"]').attr('content')?.trim();
  if (site) return site;
  const title = $('title').first().text().replace(/\s+/g, ' ').trim();
  return title ? title.split(/\s+[|·–—-]\s+/)[0].replace(/^(careers|jobs)\s+(at|@)\s+/i, '').trim() || null : null;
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

  try {
    // 1. A provider Contract Atlas already reads, such as a Magnit board.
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
    if (html) return probeWeb(input, url, html, country, deps, now, checks, report);
    checks.push({ name: 'Job listing found', ok: false, detail: 'No public job board or JobPosting data was found.' });
    return report({ message: 'No public job board or structured job data was found at this link.' });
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
  checks.push({ name: 'Job listing found', ok: true, detail: `This is a ${known.provider} portal, which Contract Atlas already reads.` });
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
  const errors: string[] = [];
  let found: { board: Board; read: BoardRead } | null = null;
  for (const board of boards.slice(0, 4)) {
    try {
      const read = await readBoard(board, deps.get);
      if (read.roles.length || !found) found = { board, read };
      if (read.roles.length) break;
    } catch (error) { errors.push(`${ATS_NAMES[board.ats]} board ${board.board} answered ${describeError(error)}`); }
  }
  const named = boards.slice(0, 4).map(b => `${ATS_NAMES[b.ats]} board ${b.board}`).join(', ');
  checks.push({ name: 'Job listing found', ok: true, detail: `Found ${named} from ${via}.` });
  if (!found) {
    checks.push({ name: 'Public API answered', ok: false, detail: errors.join('; ') });
    return report({ message: `The board did not answer (${errors.join('; ')}).` });
  }
  const { board, read } = found;
  const api = boardUrl(board);
  checks.push({ name: 'Public API answered', ok: read.roles.length > 0, detail: `${api} listed ${read.roles.length} open ${read.roles.length === 1 ? 'role' : 'roles'}.` });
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
  checks.push({ name: 'Descriptions parsed', ok: described > 0 || expectNone, detail: expectNone && !described ? `${ATS_NAMES[board.ats]} lists roles without descriptions, so cards link to the original posting for the details.` : `${described} of ${usable.length} roles carry a full description, split into headings, paragraphs and lists.` });
  checks.push({ name: 'Contract roles', ok: true, detail: contract.length ? `${contract.length} of ${usable.length} roles are contract work. Only these appear in the feed.` : `None of the ${usable.length} roles is contract work right now. The source will show “No open roles” until one is posted.` });
  if (!usable.length) return report({ api, totalRoles: read.roles.length, message: 'The board answered, but none of its roles had a title and an https link.' });
  if (!described && !expectNone) return report({ api, totalRoles: read.roles.length, message: 'The board answered, but no role description could be read.' });

  const source: AddedSource = { id, company, provider: 'Board', url: url.href, country, ats: board.ats, board: board.board, addedAt: now };
  const contractSamples = usable.filter(p => isContractRole(p.role)).slice(0, 4).map(p => sample(p.job!, true));
  const otherSamples = usable.filter(p => !isContractRole(p.role)).slice(0, Math.max(0, 4 - contractSamples.length)).map(p => sample(p.job!, false));
  return report({
    ok: true, source, api, totalRoles: read.roles.length, contractRoles: contract.length, describedRoles: described,
    samples: [...contractSamples, ...otherSamples],
    message: `${company} can be added. Its ${ATS_NAMES[board.ats]} board lists ${read.roles.length} open ${read.roles.length === 1 ? 'role' : 'roles'}, and ${contract.length} ${contract.length === 1 ? 'is' : 'are'} contract work.`,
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
