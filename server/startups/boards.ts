// Public job board readers for StartupAtlas.
//
// Startups mostly publish their openings through hosted applicant tracking
// systems that expose a public, read-only posting API meant for embedding on
// careers pages. Each reader below turns one of those APIs into the same
// StartupRole shape. Nothing here needs a key or a login.
import { load } from 'cheerio/slim';
import { describeError, robotsAllowed } from '../adapters.js';
import { readWorkdayBoard, workdayBoardsIn, workdayFromSlug, workdayPage, workdaySlug } from '../workday.js';

// 'site' is a company's own careers page that lists each opening as a link
// to its own page there. It is only found by reading a careers page, so it
// stays out of ATS_LIST and can never be named for an added contract source.
// 'yc' is a company's jobs page on Y Combinator's company directory, which
// only startups list, so it stays out of ATS_LIST for the same reason.
// 'workday' is a Workday career site, named "{host}/{tenant}/{site}" (see
// server/workday.ts).
export type Ats = 'ashby' | 'greenhouse' | 'lever' | 'workable' | 'gem' | 'teamtailor' | 'rippling' | 'recruitee' | 'manatal' | 'comeet' | 'workday' | 'site' | 'yc';
export const ATS_LIST: Ats[] =['ashby', 'greenhouse', 'lever', 'workable', 'gem', 'teamtailor', 'rippling', 'recruitee', 'manatal', 'comeet', 'workday'];

export interface StartupRole {
  id: string;
  title: string;
  team: string | null;
  location: string;
  remote: boolean;
  employmentType: string | null;
  postedAt: string | null;
  url: string;
  payMin: number | null;
  payMax: number | null;
  currency: string | null;
  payInterval: string | null;
  summary: string;
  /** The full posting as the board serves it (HTML or plain text), when the
   * board's listing carries it. Added contract sources keep it so the site can
   * show the whole description. The startup tab stores only the summary. */
  description?: string;
}

export interface Board { ats: Ats; board: string }
export interface BoardRead {
  roles: StartupRole[]; boardName: string | null; text: string;
  /** The company website a directory page names, so a page that belongs to a
   * different company with the same name can be turned down. */
  website?: string | null;
  /** How many roles the board says it has, when it reads only the newest. */
  total?: number;
}
/** A POST body, for the few boards (Workday) whose list is a search request. */
export interface PostInit { method: 'POST'; body: string }
export type Get = (url: string, init?: PostInit) => Promise<string>;

// The site links every role to its original posting, so only a short
// snippet is kept to keep the bundled snapshot small.
const SUMMARY_CHARS = 160;
type Row = Record<string, any>;

export function plain(html: string | null | undefined): string {
  if (!html) return '';
  const text = /<[a-z!/]/i.test(html) ? load(`<div>${html}</div>`)('div').first().text() : html;
  return text.replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}
function clip(text: string): string {
  return text.length <= SUMMARY_CHARS ? text : text.slice(0, SUMMARY_CHARS).replace(/\s+\S*$/, '') + '…';
}
function iso(value: unknown): string | null {
  if (value == null || value === '') return null;
  const d = typeof value === 'number' ? new Date(value) : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
function num(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.replace(/[^0-9.]/g, '')) : Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function https(url: unknown): string | null {
  try { const u = new URL(String(url)); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; }
}
const REMOTE_WORDS = /\bremote\b|\banywhere\b|work from home/i;
function interval(value: unknown): string | null {
  const v = String(value ?? '').toLowerCase();
  if (/hour/.test(v)) return 'hour';
  if (/year|annual|salary/.test(v)) return 'year';
  if (/month/.test(v)) return 'month';
  if (/week/.test(v)) return 'week';
  if (/day/.test(v)) return 'day';
  return v ? null : null;
}
const enc = encodeURIComponent;

export function readAshby(data: Row, board: string): BoardRead {
  const jobs: Row[] = Array.isArray(data?.jobs) ? data.jobs : [];
  const roles: StartupRole[] = [];
  const text: string[] = [];
  for (const j of jobs) {
    if (j.isListed === false) continue;
    const url = https(j.jobUrl) ?? https(j.applyUrl) ?? `https://jobs.ashbyhq.com/${enc(board)}/${enc(j.id)}`;
    const locations = [j.location, ...(j.secondaryLocations ?? []).map((l: Row) => l?.location)].filter(Boolean);
    const salary = (j.compensation?.summaryComponents ?? []).find((c: Row) => /salary|hourly/i.test(c?.compensationType ?? '')) ?? null;
    const summary = plain(j.descriptionPlain ?? j.descriptionHtml);
    text.push(summary);
    roles.push({
      id: `ashby:${board}:${j.id}`,
      title: String(j.title ?? '').trim(),
      team: j.team || j.department || null,
      location: [...new Set(locations)].join(' · ') || (j.isRemote ? 'Remote' : 'Not listed'),
      remote: j.isRemote === true || /remote/i.test(j.workplaceType ?? '') || REMOTE_WORDS.test(locations.join(' ')),
      employmentType: j.employmentType ? String(j.employmentType).replace(/([a-z])([A-Z])/g, '$1 $2') : null,
      postedAt: iso(j.publishedAt),
      url,
      payMin: salary ? num(salary.minValue) : null,
      payMax: salary ? num(salary.maxValue) : null,
      currency: salary?.currencyCode ?? null,
      payInterval: salary ? interval(salary.interval ?? salary.compensationType) : null,
      summary: clip(summary),
      description: String(j.descriptionHtml ?? j.descriptionPlain ?? ''),
    });
  }
  return { roles: roles.filter(r => r.title), boardName: null, text: text.join('\n') };
}

export function readGreenhouse(data: Row, board: string, boardName: string | null): BoardRead {
  const jobs: Row[] = Array.isArray(data?.jobs) ? data.jobs : [];
  const text: string[] = [];
  const roles = jobs.map((j): StartupRole => {
    // The API escapes the posting's HTML, so reading it as text gives the HTML back.
    const html = j.content ? load(`<div>${j.content}</div>`)('div').first().text() : '';
    const summary = plain(html);
    text.push(summary);
    const location = String(j.location?.name ?? '').trim();
    return {
      id: `greenhouse:${board}:${j.id}`,
      title: String(j.title ?? '').trim(),
      team: j.departments?.[0]?.name ?? null,
      location: location || 'Not listed',
      remote: REMOTE_WORDS.test(location),
      employmentType: null,
      postedAt: iso(j.first_published ?? j.updated_at),
      url: https(j.absolute_url) ?? `https://job-boards.greenhouse.io/${enc(board)}/jobs/${enc(j.id)}`,
      payMin: null, payMax: null, currency: null, payInterval: null,
      summary: clip(summary),
      description: html,
    };
  });
  return { roles: roles.filter(r => r.title), boardName, text: text.join('\n') };
}

export function readLever(data: unknown, board: string): BoardRead {
  const jobs: Row[] = Array.isArray(data) ? data : [];
  const text: string[] = [];
  const roles = jobs.map((j): StartupRole => {
    const summary = plain(j.descriptionPlain ?? j.description);
    text.push(summary);
    const c = j.categories ?? {};
    const locations: string[] = (Array.isArray(c.allLocations) && c.allLocations.length ? c.allLocations : [c.location]).filter(Boolean);
    const s = j.salaryRange;
    return {
      id: `lever:${board}:${j.id}`,
      title: String(j.text ?? '').trim(),
      team: c.team || c.department || null,
      location: locations.join(' · ') || 'Not listed',
      remote: /remote/i.test(j.workplaceType ?? '') || REMOTE_WORDS.test(locations.join(' ')),
      employmentType: c.commitment || null,
      postedAt: iso(j.createdAt),
      url: https(j.hostedUrl) ?? `https://jobs.lever.co/${enc(board)}/${enc(j.id)}`,
      payMin: s ? num(s.min) : null,
      payMax: s ? num(s.max) : null,
      currency: s?.currency ?? null,
      payInterval: s ? interval(s.interval) : null,
      summary: clip(summary),
      description: leverDescription(j),
    };
  });
  return { roles: roles.filter(r => r.title), boardName: null, text: text.join('\n') };
}

// Lever splits a posting into an opening, titled lists and a closing note.
function leverDescription(j: Row): string {
  const lists = (Array.isArray(j.lists) ? j.lists : []).map((l: Row) => `<h3>${String(l?.text ?? '')}</h3><ul>${String(l?.content ?? '')}</ul>`);
  return [j.description ?? j.descriptionPlain ?? '', ...lists, j.additional ?? j.additionalPlain ?? ''].filter(Boolean).join('\n');
}

export function readWorkable(data: Row, board: string): BoardRead {
  const jobs: Row[] = Array.isArray(data?.jobs) ? data.jobs : [];
  const roles = jobs.map((j): StartupRole => {
    const place = [j.city, j.state, j.country].filter(Boolean).join(', ');
    const locations = Array.isArray(j.locations) && j.locations.length
      ? j.locations.map((l: Row) => [l.city, l.region, l.country].filter(Boolean).join(', ')).filter(Boolean)
      : [place].filter(Boolean);
    return {
      id: `workable:${board}:${j.shortcode ?? j.id}`,
      title: String(j.title ?? '').trim(),
      team: j.department || null,
      location: locations.join(' · ') || (j.telecommuting ? 'Remote' : 'Not listed'),
      remote: j.telecommuting === true || REMOTE_WORDS.test(locations.join(' ')),
      employmentType: j.employment_type || null,
      postedAt: iso(j.published_on ?? j.created_at),
      url: https(j.url) ?? https(j.shortlink) ?? `https://apply.workable.com/${enc(board)}/j/${enc(j.shortcode)}/`,
      payMin: null, payMax: null, currency: null, payInterval: null,
      summary: '',
    };
  });
  return { roles: roles.filter(r => r.title), boardName: data?.name ?? null, text: '' };
}

export function readGem(data: unknown, board: string): BoardRead {
  const jobs: Row[] = Array.isArray(data) ? data : [];
  const text: string[] = [];
  const roles = jobs.map((j): StartupRole => {
    const summary = plain(j.content_plain ?? j.content);
    text.push(summary);
    const location = String(j.location?.name ?? j.offices?.[0]?.name ?? '').trim();
    return {
      id: `gem:${board}:${j.id}`,
      title: String(j.title ?? '').trim(),
      team: j.departments?.[0]?.name ?? null,
      location: location || 'Not listed',
      remote: /remote/i.test(j.location_type ?? '') || REMOTE_WORDS.test(location),
      employmentType: j.employment_type ? String(j.employment_type).replace(/_/g, ' ') : null,
      postedAt: iso(j.first_published_at ?? j.created_at ?? j.updated_at),
      url: https(j.absolute_url) ?? `https://jobs.gem.com/${enc(board)}/${enc(j.id)}`,
      payMin: null, payMax: null, currency: null, payInterval: null,
      summary: clip(summary),
      description: String(j.content ?? j.content_plain ?? ''),
    };
  });
  return { roles: roles.filter(r => r.title), boardName: null, text: text.join('\n') };
}

// Teamtailor publishes an RSS feed of open jobs on every career site.
export function readTeamtailor(xml: string, board: string): BoardRead {
  const $ = load(xml, { xml: true });
  const text: string[] = [];
  const roles: StartupRole[] = [];
  $('item').each((_, el) => {
    const item = $(el);
    const link = https(item.find('link').first().text().trim());
    if (!link) return;
    const summary = plain(item.find('description').first().text());
    text.push(summary);
    const locations = item.find('tt\\:location, location').map((_, l) => $(l).find('tt\\:city, city').text().trim() || $(l).text().trim()).get().filter(Boolean);
    const remoteStatus = item.find('remoteStatus, tt\\:remoteStatus').first().text();
    roles.push({
      id: `teamtailor:${board}:${link.split('/jobs/')[1]?.split(/[/?]/)[0] ?? link}`,
      title: item.find('title').first().text().trim(),
      team: item.find('department, tt\\:department').first().text().trim() || null,
      location: [...new Set(locations)].join(' · ') || 'Not listed',
      remote: /remote|fully|hybrid/i.test(remoteStatus) ? /fully|remote/i.test(remoteStatus) : REMOTE_WORDS.test(locations.join(' ')),
      employmentType: null,
      postedAt: iso(item.find('pubDate').first().text()),
      url: link,
      payMin: null, payMax: null, currency: null, payInterval: null,
      summary: clip(summary),
      description: item.find('description').first().text(),
    });
  });
  return { roles: roles.filter(r => r.title), boardName: null, text: text.join('\n') };
}

// Rippling's public board API answers with a flat list of postings, and a
// role open in several places appears once per location under one uuid, so
// rows are merged by uuid. The list carries no description, pay or date.
function placeName(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  const v = value as Row;
  return String(v.label ?? v.name ?? v.displayName ?? [v.city, v.state, v.country].filter(Boolean).join(', ') ?? '').trim();
}
export function readRippling(data: unknown, board: string): BoardRead {
  const rows: Row[] = Array.isArray(data) ? data : Array.isArray((data as Row)?.items) ? (data as Row).items : Array.isArray((data as Row)?.results) ? (data as Row).results : [];
  const byId = new Map<string, { row: Row; places: string[]; remote: boolean }>();
  for (const j of rows) {
    const id = String(j.uuid ?? j.id ?? '');
    if (!id) continue;
    const places = [j.workLocation, ...(Array.isArray(j.workLocations) ? j.workLocations : []), ...(Array.isArray(j.locations) ? j.locations : [])].map(placeName).filter(Boolean);
    const remote = /remote/i.test(String(j.workplaceType ?? j.locationType ?? '')) || REMOTE_WORDS.test(places.join(' '));
    const seen = byId.get(id);
    if (seen) { seen.places.push(...places); seen.remote ||= remote; } else byId.set(id, { row: j, places, remote });
  }
  const roles = [...byId.entries()].map(([id, { row: j, places, remote }]): StartupRole => ({
    id: `rippling:${board}:${id}`,
    title: String(j.name ?? j.title ?? '').trim(),
    team: placeName(j.department) || null,
    location: [...new Set(places)].join(' · ') || 'Not listed',
    remote,
    employmentType: j.employmentType ? String(placeName(j.employmentType)).replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase()) : null,
    postedAt: iso(j.createdOn ?? j.publishedAt ?? j.createdAt),
    url: https(j.url) ?? `https://ats.rippling.com/${enc(board)}/jobs/${enc(id)}`,
    payMin: null, payMax: null, currency: null, payInterval: null,
    summary: '',
  }));
  return { roles: roles.filter(r => r.title), boardName: null, text: '' };
}

// Recruitee serves every published offer, with its description, at
// /api/offers/ on the company's careers site.
export function readRecruitee(data: Row, board: string): BoardRead {
  const offers: Row[] = Array.isArray(data?.offers) ? data.offers : [];
  const text: string[] = [];
  const roles = offers.filter(o => !o.status || o.status === 'published').map((o): StartupRole => {
    const summary = plain(o.description);
    text.push(summary);
    const places: string[] = Array.isArray(o.locations) && o.locations.length
      ? o.locations.map((l: Row) => [l.city, l.country ?? l.country_code].filter(Boolean).join(', ') || placeName(l)).filter(Boolean)
      : [o.location || [o.city, o.country ?? o.country_code].filter(Boolean).join(', ')].filter(Boolean);
    const s = o.salary ?? {};
    return {
      id: `recruitee:${board}:${o.id ?? o.slug}`,
      title: String(o.title ?? '').trim(),
      team: o.department || null,
      location: [...new Set(places)].join(' · ') || (o.remote ? 'Remote' : 'Not listed'),
      remote: o.remote === true || REMOTE_WORDS.test(places.join(' ')),
      employmentType: o.employment_type_code ? String(o.employment_type_code).replace(/_/g, ' ').replace(/^./, (c: string) => c.toUpperCase()) : null,
      postedAt: iso(typeof o.published_at === 'string' ? o.published_at.replace(' UTC', 'Z').replace(' ', 'T') : o.published_at ?? o.created_at),
      url: https(o.careers_url) ?? https(o.careers_apply_url) ?? `${recruiteeOrigin(board)}/o/${enc(o.slug ?? '')}`,
      payMin: num(s.min), payMax: num(s.max), currency: s.currency ?? null, payInterval: s.period ? interval(s.period) : null,
      summary: clip(summary),
      description: [o.description, o.requirements ? `<h3>Requirements</h3>${o.requirements}` : ''].filter(Boolean).join('\n'),
    };
  });
  return { roles: roles.filter(r => r.title), boardName: null, text: text.join('\n') };
}
// A Recruitee board is either a recruitee.com subdomain or the company's own
// careers host, such as careers.example.com.
function recruiteeOrigin(board: string): string {
  return board.includes('.') ? `https://${board}` : `https://${enc(board)}.recruitee.com`;
}

// Manatal hosts careers pages at careers-page.com/{slug} and serves their
// published jobs from an open, keyless API. The API has two shapes in the
// wild (a paged `results` list with `next`, and an `items` list with
// `pages`), so the reader accepts both and reads the title from
// `position_name`, `name` or the first translation.
export function readManatal(data: Row, board: string): BoardRead {
  const jobs: Row[] = Array.isArray(data?.results) ? data.results : Array.isArray(data?.items) ? data.items : [];
  const text: string[] = [];
  const roles = jobs.filter(j => !j.status || j.status === 'published').map((j): StartupRole => {
    const translation: Row = Array.isArray(j.translations) ? j.translations[0] ?? {} : {};
    const summary = plain(j.description ?? translation.description);
    text.push(summary);
    const place: Row = j.location && typeof j.location === 'object' ? j.location : {};
    const location = String(j.location_display ?? (typeof j.location === 'string' ? j.location : '') ?? '').trim()
      || [j.city ?? place.city, j.state ?? place.state, j.country ?? place.country].filter(Boolean).join(', ');
    const code = String(j.hash ?? j.id ?? '');
    const hidden = j.is_hide_salary === true || j.is_salary_visible === false;
    return {
      id: `manatal:${board}:${code}`,
      title: String(j.position_name ?? j.name ?? translation.name ?? '').trim(),
      team: placeName(j.department) || null,
      location: location || (j.is_remote ? 'Remote' : 'Not listed'),
      remote: j.is_remote === true || REMOTE_WORDS.test(location),
      employmentType: j.contract_details ? String(j.contract_details).replace(/_/g, ' ').replace(/^./, (c: string) => c.toUpperCase()) : null,
      postedAt: iso(j.published_at ?? j.created_at),
      url: https(j.url) ?? (j.hash ? `https://www.careers-page.com/${enc(board)}/job/${enc(j.hash)}` : `https://www.careers-page.com/${enc(board)}`),
      payMin: hidden ? null : num(j.salary_min ?? j.minimum_salary),
      payMax: hidden ? null : num(j.salary_max ?? j.maximum_salary),
      currency: hidden ? null : (j.currency_code ?? j.currency ?? null),
      payInterval: hidden ? null : interval(j.salary_frequency ?? j.payment_frequency) ?? impliedPeriod(num(j.salary_min ?? j.minimum_salary), num(j.salary_max ?? j.maximum_salary)),
      summary: clip(summary),
      description: String(j.description ?? translation.description ?? ''),
    };
  });
  return { roles: roles.filter(r => r.title && !r.id.endsWith(':')), boardName: null, text: text.join('\n') };
}

// The legacy career page API gives pay without a period, so the period is
// read from the size of the figures. Only clear cases get one.
function impliedPeriod(min: number | null, max: number | null): string | null {
  const top = max ?? min;
  if (!top) return null;
  if (top >= 20_000) return 'year';
  if (top <= 500) return 'hour';
  return null;
}

// The hosted careers page links each opening as /{slug}/job/{code}, which is
// read when the API does not answer.
export function readManatalHtml(html: string, board: string): BoardRead {
  const $ = load(html);
  const pattern = new RegExp(`/${board.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/job/([A-Za-z0-9]+)/?(?:[?#]|$)`, 'i');
  const roles: StartupRole[] = [];
  $('a[href]').each((_, el) => {
    const a = $(el);
    const code = (a.attr('href') ?? '').match(pattern)?.[1];
    const title = (a.find('h5, h4, h3, strong').first().text() || a.text()).replace(/\s+/g, ' ').trim();
    if (!code || !title || /^(apply|refer)/i.test(title) || roles.some(r => r.id.endsWith(`:${code}`))) return;
    roles.push({
      id: `manatal:${board}:${code}`, title, team: null, location: 'Not listed', remote: REMOTE_WORDS.test(title),
      employmentType: null, postedAt: null, url: `https://www.careers-page.com/${enc(board)}/job/${code}`,
      payMin: null, payMax: null, currency: null, payInterval: null, summary: '',
    });
  });
  const boardName = $('title').first().text().replace(/\s*[-|].*$/, '').replace(/^\s*Job Openings\s*(at)?\s*/i, '').trim() || null;
  return { roles, boardName, text: '' };
}

async function readManatalBoard(board: string, get: Get): Promise<BoardRead> {
  const roles: StartupRole[] = [];
  const text: string[] = [];
  let firstJob: Row | null = null;
  let url: string | null = boardUrl({ ats: 'manatal', board });
  try {
    for (let page = 1; url && page <= 5; page++) {
      let data: any;
      try { data = JSON.parse(await get(url)); } catch (error) {
        if (error instanceof SyntaxError) throw new Error('Board did not answer with JSON.');
        throw error;
      }
      if (!Array.isArray(data?.results) && !Array.isArray(data?.items)) throw new Error('Not a Manatal board.');
      firstJob ??= (data.results ?? data.items)[0] ?? null;
      const read = readManatal(data, board);
      roles.push(...read.roles.filter(r => !roles.some(x => x.id === r.id)));
      text.push(read.text);
      const next = https(data.next);
      url = next ?? (Number(data.pages) > page ? `${boardUrl({ ats: 'manatal', board })}&page=${page + 1}` : null);
    }
    // The open API's field names are not documented and the legacy one has
    // no posting date, so a board whose pay period cannot be read prints its
    // field names in the refresh log for the reader to be extended.
    if (firstJob && roles.some(r => (r.payMin || r.payMax) && !r.payInterval)) {
      console.warn(`Manatal board ${board} answered pay without a readable period; job fields: ${Object.keys(firstJob).sort().join(', ')}`);
    }
    return { roles, boardName: null, text: text.join('\n') };
  } catch (apiError) {
    let html: string;
    try { html = await get(`https://www.careers-page.com/${enc(board)}`); } catch (error) {
      throw new Error(`${describe(apiError)}, and the careers page answered ${describe(error)}`);
    }
    const read = readManatalHtml(html, board);
    if (!read.roles.length) throw new Error(`${describe(apiError)}, and the careers page (${html.length} characters) listed no roles`);
    return read;
  }
}
// Comeet keeps its posting API behind a per-company token, but a Comeet
// careers site renders every opening into the page as a link. On the
// company's own domain the link is {careers}/co/{location}/{position}/{slug}/all
// and on Comeet's hosted page it is comeet.com/jobs/{company}/{uid}/{slug}/{position}.
// The board is the careers page without its scheme, for example
// pluto.security/careers, or comeet.com/jobs/{company}/{uid} for a hosted page.
const COMEET_UID = '[0-9A-F]{2}\\.[0-9A-F]{2,5}';
const COMEET_OWN = new RegExp(`/co/([^/?#]+)/(${COMEET_UID})/([^/?#]+)(?:/all)?/?(?:[?#]|$)`, 'i');
const COMEET_HOSTED = new RegExp(`comeet\\.(?:com|co)/jobs/[^/]+/${COMEET_UID}/([^/?#]+)/(${COMEET_UID})/?(?:[?#]|$)`, 'i');

function comeetPage(board: string): string {
  return /^https?:\/\//i.test(board) ? board : `https://${board.replace(/^\/+/, '')}`;
}
function placeFromSlug(slug: string): string {
  const words = decodeURIComponent(slug).split(/[-_]+/).filter(Boolean);
  if (words.length === 1 && words[0].length <= 3) return words[0].toUpperCase();
  return words.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

// True when a careers page lists openings the way a Comeet careers site does.
export function hasComeetLinks(html: string): boolean {
  return new RegExp(`/co/[^/"'?#\\s]+/${COMEET_UID}/[^/"'?#\\s]+`, 'i').test(html);
}

export function readComeetHtml(html: string, board: string): BoardRead {
  const $ = load(html);
  const base = comeetPage(board);
  const roles: StartupRole[] = [];
  $('a[href]').each((_, el) => {
    const a = $(el);
    let url: URL;
    try { url = new URL(a.attr('href') ?? '', base); } catch { return; }
    if (url.protocol !== 'https:') return;
    const own = url.pathname.match(COMEET_OWN);
    const hosted = own ? null : url.toString().match(COMEET_HOSTED);
    const position = own?.[2] ?? hosted?.[2];
    if (!position) return;
    const id = `comeet:${board}:${position.toUpperCase()}`;
    if (roles.some(r => r.id === id)) return;
    const slug = own?.[3] ?? hosted?.[1] ?? '';
    const heading = a.find('h1, h2, h3, h4, h5, h6, strong').first().text().replace(/\s+/g, ' ').trim();
    const direct = a.clone().children().remove().end().text().replace(/\s+/g, ' ').trim();
    const title = heading || direct || placeFromSlug(slug);
    if (!title || /^(apply|read more|learn more|view|see more|details)\b/i.test(title)) return;
    const location = own ? placeFromSlug(own[1]) : 'Not listed';
    const words = a.text().replace(/\s+/g, ' ');
    roles.push({
      id, title, team: null, location, remote: REMOTE_WORDS.test(location) || REMOTE_WORDS.test(words),
      employmentType: /full[- ]time/i.test(words) ? 'Full-time' : /part[- ]time/i.test(words) ? 'Part-time' : null,
      postedAt: null, url: url.toString().replace(/[?#].*$/, ''),
      payMin: null, payMax: null, currency: null, payInterval: null, summary: '',
    });
  });
  const boardName = $('meta[property="og:site_name"]').attr('content')?.trim() || null;
  return { roles, boardName, text: '' };
}

// A careers site that draws its list with Comeet's widget puts the company
// uid and the careers token in the page (a COMEET.init call or the
// WordPress plugin's comeetvar), and the
// widget reads the positions from Comeet's Careers API with them. Both are
// read from the page on every run and never stored.
export function comeetConfig(html: string): { uid: string; token: string } | null {
  // The widget snippet uses company-uid and token, and Comeet's WordPress
  // plugin sets comeet_uid and comeet_token on a comeetvar object.
  const uid = html.match(new RegExp(`["']?(?:company|comeet)[-_]uid["']?\\s*[:=]\\s*["'](${COMEET_UID})["']`, 'i'))?.[1];
  const token = html.match(/["']?(?:comeet_)?token["']?\s*:\s*["']([A-Za-z0-9]{10,64})["']/)?.[1];
  return uid && token ? { uid: uid.toUpperCase(), token } : null;
}
// Up to four short stretches of page text around the word Comeet, with
// whitespace collapsed and anything that looks like a long token masked.
export function comeetMentions(html: string): string[] {
  const out: string[] = [];
  let last = -Infinity;
  for (const m of html.matchAll(/comeet/gi)) {
    if (out.length >= 4) break;
    const at = m.index ?? 0;
    if (at < last + 120) continue;
    last = at;
    out.push(html.slice(Math.max(0, at - 100), at + 140).replace(/\s+/g, ' ').replace(/[A-Za-z0-9]{24,}/g, '[long]').trim());
  }
  return out;
}
export function comeetApiUrl(uid: string, token: string): string {
  return `https://www.comeet.co/careers-api/2.0/company/${enc(uid)}/positions?token=${enc(token)}`;
}

// Turns the Careers API's position list (a bare array) into roles.
export function readComeetApi(data: unknown, board: string): BoardRead {
  const list: Row[] = Array.isArray(data) ? data : [];
  const roles = list.map((p): StartupRole => {
    const place: Row = p.location && typeof p.location === 'object' ? p.location : {};
    const location = String(place.name ?? '').trim() || [place.city, place.state, place.country].filter(Boolean).join(', ');
    const workplace = String(p.workplace_type ?? '');
    // Comeet replaced location.is_remote with workplace_type, so the old
    // flag only counts when a position has no workplace type.
    const remote = workplace ? /remote/i.test(workplace) : place.is_remote === true || REMOTE_WORDS.test(location);
    return {
      id: `comeet:${board}:${String(p.uid ?? '').toUpperCase()}`,
      title: String(p.name ?? '').trim(),
      team: p.department ? String(p.department) : null,
      location: location || (remote ? 'Remote' : 'Not listed'),
      remote,
      employmentType: p.employment_type ? String(p.employment_type) : null,
      // time_updated is when the position last changed, not when it was
      // posted, so roles keep their first seen date instead.
      postedAt: null,
      url: https(p.url_active_page) ?? https(p.url_comeet_hosted_page) ?? comeetPage(board),
      payMin: null, payMax: null, currency: null, payInterval: null, summary: '',
    };
  });
  const name = list.find(p => p?.company_name)?.company_name;
  return { roles: roles.filter(r => r.title && !r.id.endsWith(':')), boardName: name ? String(name) : null, text: '' };
}

async function readComeetBoard(board: string, get: Get): Promise<BoardRead> {
  const page = comeetPage(board);
  const at = new URL(page);
  let robots: string | null = null;
  try { robots = await get(`${at.origin}/robots.txt`); } catch { /* no robots file */ }
  if (robots && !robots.includes('<html') && !robotsAllowed(robots, at.pathname)) throw new Error('The careers page disallows automated reading.');
  const html = await get(page);
  const read = readComeetHtml(html, board);
  if (read.roles.length) return read;
  const config = comeetConfig(html);
  if (!config) {
    const hint = /comeet/i.test(html) ? 'mentions Comeet but gave no company uid and token' : 'does not mention Comeet';
    // The refresh log shows how the page refers to Comeet, so the reader can
    // be taught that form. Only the log sees this, never the site.
    const mentions = comeetMentions(html);
    if (mentions.length) console.warn(`Comeet board ${board} mentions Comeet without a readable uid and token: ${mentions.join(' | ')}`);
    throw new Error(`The careers page (${html.length} characters) listed no Comeet positions and ${hint}`);
  }
  let data: unknown;
  try { data = JSON.parse(await get(comeetApiUrl(config.uid, config.token))); } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`The Comeet Careers API for company ${config.uid} did not answer with JSON`);
    throw new Error(`The Comeet Careers API for company ${config.uid} answered ${describe(error)}`);
  }
  if (!Array.isArray(data)) throw new Error(`The Comeet Careers API for company ${config.uid} did not answer with a position list`);
  const api = readComeetApi(data, board);
  return { ...api, boardName: api.boardName ?? read.boardName };
}

// ---- Careers pages on the company's own site ----
//
// Some startups list their openings on their own careers page (often a
// Webflow or WordPress collection) with one page per role under the careers
// path, such as /careers/digital-marketing-manager, and take applications
// there. Each such link is a role. The title comes from the heading in the
// card around the link, because the link text is often just "Apply Now".

const BUTTON_WORDS = /^(apply( now| here| today)?|read more|learn more|view( role| job| position| details)?|see (more|role|details)|details|more|open|join us|→|>)$/i;
const NOT_ROLE_SLUGS = new Set(['apply', 'jobs', 'job', 'openings', 'open-positions', 'positions', 'roles', 'all', 'life', 'culture', 'benefits', 'team', 'faq', 'internships', 'general-application', 'page', 'search', 'feed', 'category', 'tag', 'values', 'our-values', 'perks', 'diversity', 'students', 'university', 'open-roles', 'interview-process', 'hiring-process', 'how-we-hire', 'life-at-work', 'privacy', 'privacy-policy']);
// Index pages such as /careers/job-openings list roles rather than being one.
// A section of a company site that holds one page per opening.
const JOB_SECTION = /^(\/(?:jobs?|positions|openings|roles|vacancies|opportunities|careers))\/[^/]+$/i;
const INDEX_SLUG = /^(job|current|open|all|see|view)[-_]?(openings|positions|roles|jobs|opportunities|vacancies)$/i;
const TYPE_WORDS = /^(full[- ]?time|part[- ]?time|contract(or)?|temporary|intern(ship)?|freelance)$/i;
const PLACE_WORDS = /\bremote\b|\bhybrid\b|on[- ]?site|,|\b(us|usa|uk|eu|emea|apac|india|europe|africa|americas|canada|germany|london|new york|san francisco|bay area|bengaluru|bangalore|toronto|berlin|paris|tel aviv|singapore|sydney|austin|seattle|boston|nyc|sf)\b/i;

function sitePage(board: string): string {
  return /^https?:\/\//i.test(board) ? board : `https://${board.replace(/^\/+/, '')}`;
}
function titleFromSlug(slug: string): string {
  return decodeURIComponent(slug).split(/[-_]+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// The roles a careers page links to, one level below its own path on the
// same site. Links elsewhere on the site (blog posts, the home page, other
// sections) never count, and neither do links to a hosted board.
export function readSiteHtml(html: string, board: string): BoardRead {
  const $ = load(html);
  const page = new URL(sitePage(board));
  const host = page.hostname.replace(/^www\./, '');
  const base = page.pathname.replace(/\/+$/, '');
  const matches: { url: string; slug: string; el: any }[] = [];
  $('a[href]').each((_, el) => {
    let url: URL;
    try { url = new URL($(el).attr('href') ?? '', page); } catch { return; }
    if (url.protocol !== 'https:' || url.hostname.replace(/^www\./, '') !== host) return;
    const path = url.pathname.replace(/\/+$/, '');
    if (!base) return;
    // Some careers pages (Netris) link each opening under a jobs section of
    // the same site, such as /careers linking /jobs/<role>.
    const section = path.startsWith(`${base}/`) ? base : path.match(JOB_SECTION)?.[1];
    if (!section) return;
    const rest = path.slice(section.length + 1);
    if (!rest || rest.includes('/') || rest.length < 4 || NOT_ROLE_SLUGS.has(rest.toLowerCase()) || INDEX_SLUG.test(rest) || /\.(pdf|png|jpe?g|svg|webp)$/i.test(rest)) return;
    matches.push({ url: `${url.origin}${path}`, slug: rest, el });
  });
  const roleUrls = new Set(matches.map(m => m.url));
  const roles: StartupRole[] = [];
  for (const { url, slug, el } of matches) {
    const id = `site:${host}:${slug.toLowerCase()}`;
    if (roles.some(r => r.id === id)) continue;
    // The card is the largest ancestor that still holds links to this role only.
    let card = $(el);
    for (let parent = card.parent(); parent.length && !parent.is('body, html'); parent = parent.parent()) {
      const others = parent.find('a[href]').toArray().some(a => {
        try { const u = new URL($(a).attr('href') ?? '', page); return roleUrls.has(`${u.origin}${u.pathname.replace(/\/+$/, '')}`) && `${u.origin}${u.pathname.replace(/\/+$/, '')}` !== url; } catch { return false; }
      });
      if (others) break;
      card = parent;
    }
    // A heading block can wrap the team line too (hosted·ai's cards do), so
    // only its first line is the title.
    const firstLine = (node: any): string => {
      const n = $(node);
      if (!n.length) return '';
      const parts = n.find('*').toArray().filter(x => !$(x).children().length).map(x => squash($(x).text())).filter(Boolean);
      return parts[0] ?? squash(n.text());
    };
    const heading = firstLine(card.find('h1, h2, h3, h4, h5, h6').first())
      || firstLine(card.find('[class*="title" i], [class*="name" i], strong').first());
    // A link made of several spans is split into its lines, so "Remote" and
    // "Apply Now" never run together into a title.
    const anchor = $(el);
    const lines = anchor.find('*').length
      ? anchor.find('*').toArray().filter(n => !$(n).children().length).map(n => squash($(n).text()))
      : [squash(anchor.text())];
    const linkText = lines.find(t => t && !BUTTON_WORDS.test(t) && !TYPE_WORDS.test(t) && !PLACE_WORDS.test(t)) ?? '';
    let title = heading || linkText || titleFromSlug(slug);
    if (title.length > 120) title = titleFromSlug(slug);
    // The other short lines in the card carry the team, the place and the type.
    const leaves: string[] = [];
    card.find('*').each((_, node) => {
      const n = $(node);
      if (n.children().length) return;
      // "Customers · full-time" holds two facts, so it is split.
      for (const text of squash(n.text()).split(/\s+[·|•]\s+/).map(squash)) {
        if (text && text !== title && !BUTTON_WORDS.test(text) && text.length <= 80 && !leaves.includes(text)) leaves.push(text);
      }
    });
    const typeLine = leaves.find(t => TYPE_WORDS.test(t)) ?? null;
    const placeLine = leaves.find(t => t !== typeLine && PLACE_WORDS.test(t)) ?? '';
    const teamLine = leaves.find(t => t !== typeLine && t !== placeLine && t.split(' ').length <= 4) ?? null;
    roles.push({
      id, title, team: teamLine, location: placeLine || 'Not listed', remote: REMOTE_WORDS.test(placeLine),
      employmentType: typeLine ? typeLine.replace(/^full[- ]?time$/i, 'Full-time').replace(/^part[- ]?time$/i, 'Part-time') : null,
      postedAt: null, url, payMin: null, payMax: null, currency: null, payInterval: null, summary: '',
    });
  }
  const boardName = $('meta[property="og:site_name"]').attr('content')?.trim() || null;
  return { roles, boardName, text: '' };
}

async function readSiteBoard(board: string, get: Get): Promise<BoardRead> {
  const page = sitePage(board);
  const at = new URL(page);
  let robots: string | null = null;
  try { robots = await get(`${at.origin}/robots.txt`); } catch { /* no robots file */ }
  if (robots && !robots.includes('<html') && !robotsAllowed(robots, at.pathname)) throw new Error('The careers page disallows automated reading.');
  const html = await get(page);
  const read = readSiteHtml(html, board);
  if (!read.roles.length) throw new Error(`The careers page (${html.length} characters) linked to no role pages under ${at.pathname}`);
  return read;
}

// ---- Y Combinator company jobs pages ----
// Some YC startups have no hosted board and list their openings only on
// their YC company page. The page carries its data as JSON in a data-page
// attribute, and every opening also has a link of the form
// /companies/<slug>/jobs/<id>-<title>, which is the fallback.
const YC_ORIGIN = 'https://www.ycombinator.com';
export function ycPage(board: string): string {
  return `${YC_ORIGIN}/companies/${enc(board)}/jobs`;
}
function findKey(value: unknown, key: string, depth = 0): unknown {
  if (!value || typeof value !== 'object' || depth > 8) return undefined;
  if (!Array.isArray(value) && key in (value as Row)) return (value as Row)[key];
  for (const child of Object.values(value as Row)) {
    const found = findKey(child, key, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}
// "$140K - $200K", "$90/hr" or "€60K – €80K". Thousands mean a yearly salary.
export function ycPay(text: unknown): Pick<StartupRole, 'payMin' | 'payMax' | 'currency' | 'payInterval'> {
  const none = { payMin: null, payMax: null, currency: null, payInterval: null };
  const t = String(text ?? '');
  const figures = [...t.matchAll(/([$€£])\s?(\d+(?:\.\d+)?)\s?([kKmM])?/g)];
  if (!figures.length) return none;
  const value = (m: RegExpMatchArray) => Number(m[2]) * (/k/i.test(m[3] ?? '') ? 1_000 : /m/i.test(m[3] ?? '') ? 1_000_000 : 1);
  const min = value(figures[0]), max = figures[1] ? value(figures[1]) : min;
  if (!(min > 0) || max < min) return none;
  const currency = { $: 'USD', '€': 'EUR', '£': 'GBP' }[figures[0][1]] ?? null;
  const payInterval = /\/\s?(hr|hour)|hourly/i.test(t) ? 'hour' : /month/i.test(t) ? 'month' : min >= 20_000 ? 'year' : null;
  return payInterval ? { payMin: min, payMax: max, currency, payInterval } : none;
}
function ycType(value: unknown): string | null {
  const v = String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
  return { fulltime: 'Full-time', parttime: 'Part-time', contract: 'Contract', internship: 'Internship', intern: 'Internship' }[v] ?? null;
}
export function readYcHtml(html: string, board: string): BoardRead {
  const $ = load(html);
  let data: unknown;
  $('[data-page]').each((_, el) => {
    if (data) return;
    try { data = JSON.parse($(el).attr('data-page') ?? ''); } catch { /* not the page data */ }
  });
  const company = findKey(data, 'company') as Row | undefined;
  const website = typeof company?.website === 'string' ? company.website : null;
  const boardName = typeof company?.name === 'string' ? company.name : $('meta[property="og:title"]').attr('content')?.replace(/\s*[|:-].*$/, '').trim() || null;
  const slugPath = `/companies/${board.toLowerCase()}/jobs/`;
  const roleUrl = (href: unknown): string | null => {
    try {
      const u = new URL(String(href ?? ''), YC_ORIGIN);
      return u.hostname.endsWith('ycombinator.com') && u.pathname.toLowerCase().startsWith(slugPath) && u.pathname.length > slugPath.length ? `${YC_ORIGIN}${u.pathname}` : null;
    } catch { return null; }
  };
  const roles: StartupRole[] = [];
  const add = (role: Omit<StartupRole, 'id'>) => {
    const id = `yc:${board.toLowerCase()}:${role.url.slice(YC_ORIGIN.length + slugPath.length).split('-')[0]}`;
    if (role.title && !roles.some(r => r.id === id)) roles.push({ id, ...role });
  };
  const postings = findKey(data, 'jobPostings');
  if (Array.isArray(postings)) {
    for (const p of postings as Row[]) {
      const url = roleUrl(p.url ?? p.jobUrl ?? p.path);
      if (!url) continue;
      const location = String(p.location ?? p.locations ?? '').trim() || 'Not listed';
      add({
        title: plain(String(p.title ?? '')), team: typeof p.role === 'string' ? p.role : null, location,
        remote: REMOTE_WORDS.test(location) || /remote/i.test(String(p.remote ?? '')), employmentType: ycType(p.type ?? p.jobType),
        postedAt: iso(p.createdAt ?? p.postedAt ?? p.lastActive), url, summary: clip(plain(String(p.description ?? ''))),
        ...ycPay(p.salaryRange ?? p.salary),
      });
    }
  }
  if (!roles.length) {
    $('a[href]').each((_, el) => {
      const url = roleUrl($(el).attr('href'));
      const title = url ? squash($(el).text()) : '';
      if (url && title && !BUTTON_WORDS.test(title) && title.length <= 120) add({ title, team: null, location: 'Not listed', remote: false, employmentType: null, postedAt: null, url, payMin: null, payMax: null, currency: null, payInterval: null, summary: '' });
    });
  }
  return { roles, boardName, text: '', website };
}
async function readYcBoard(board: string, get: Get): Promise<BoardRead> {
  let robots: string | null = null;
  try { robots = await get(`${YC_ORIGIN}/robots.txt`); } catch { /* no robots file */ }
  const page = ycPage(board);
  if (robots && !robots.includes('<html') && !robotsAllowed(robots, new URL(page).pathname)) throw new Error('The YC company page disallows automated reading.');
  const html = await get(page);
  const read = readYcHtml(html, board);
  // An empty list is a real answer only when the page carried its data.
  if (!read.roles.length && !/data-page/.test(html)) throw new Error(`The YC company page (${html.length} characters) listed no openings and carried no page data.`);
  return read;
}

// Keeps the network cause Node's fetch hides behind a bare "fetch failed".
function describe(error: unknown): string {
  return error instanceof Error ? describeError(error) : String(error);
}

// Where each board's public listing lives.
export function boardUrl({ ats, board }: Board): string {
  const b = enc(board);
  switch (ats) {
    case 'ashby': return `https://api.ashbyhq.com/posting-api/job-board/${b}?includeCompensation=true`;
    case 'greenhouse': return `https://boards-api.greenhouse.io/v1/boards/${b}/jobs?content=true`;
    case 'lever': return `https://api.lever.co/v0/postings/${b}?mode=json`;
    case 'workable': return `https://apply.workable.com/api/v1/widget/accounts/${b}`;
    case 'gem': return `https://api.gem.com/job_board/v0/${b}/job_posts/`;
    case 'teamtailor': return `https://${b}.teamtailor.com/jobs.rss`;
    case 'rippling': return `https://api.rippling.com/platform/api/ats/v1/board/${b}/jobs`;
    case 'recruitee': return `${recruiteeOrigin(board)}/api/offers/`;
    case 'manatal': return `https://api.manatal.com/open/v3/career-page/${b}/jobs/?page_size=100`;
    case 'comeet': return comeetPage(board);
    case 'workday': { const wd = workdayFromSlug(board); return wd ? workdayPage(wd) : `https://${board}`; }
    case 'site': return sitePage(board);
    case 'yc': return ycPage(board);
  }
}

// Reads one board. Throws when the board does not exist or answers with
// something that is not a job listing, which discovery treats as a miss.
export async function readBoard(target: Board, get: Get): Promise<BoardRead> {
  if (target.ats === 'greenhouse') {
    let body: string;
    try { body = await get(boardUrl(target)); } catch (error) {
      // Some companies switch the boards API off while their hosted board
      // stays public, so a 404 falls back to reading that page.
      if (!/HTTP 404/.test(error instanceof Error ? error.message : '')) throw error;
      let usMiss: Error;
      try { return await readGreenhousePages(target.board, get, error as Error); } catch (miss) { usMiss = miss as Error; }
      // A board in Greenhouse's EU data center is missing from both US
      // routes, so its .eu hosted page is tried last.
      return readGreenhouseEu(target, get, usMiss);
    }
    return readGreenhouseApi(body, target, get);
  }
  if (target.ats === 'manatal') return readManatalBoard(target.board, get);
  if (target.ats === 'workday') return readWorkdayBoard(target.board, get);
  if (target.ats === 'comeet') return readComeetBoard(target.board, get);
  if (target.ats === 'site') return readSiteBoard(target.board, get);
  if (target.ats === 'yc') return readYcBoard(target.board, get);
  const body = await get(boardUrl(target));
  if (target.ats === 'teamtailor') {
    if (!/<rss|<channel/i.test(body)) throw new Error('Not a Teamtailor feed.');
    return readTeamtailor(body, target.board);
  }
  let data: any;
  try { data = JSON.parse(body); } catch { throw new Error('Board did not answer with JSON.'); }
  switch (target.ats) {
    case 'ashby':
      if (!Array.isArray(data?.jobs)) throw new Error('Not an Ashby board.');
      return readAshby(data, target.board);
    case 'lever':
      if (!Array.isArray(data)) throw new Error('Not a Lever board.');
      return readLever(data, target.board);
    case 'workable':
      if (!Array.isArray(data?.jobs)) throw new Error('Not a Workable board.');
      return readWorkable(data, target.board);
    case 'gem':
      if (!Array.isArray(data)) throw new Error('Not a Gem board.');
      return readGem(data, target.board);
    case 'rippling':
      if (!Array.isArray(data) && !Array.isArray(data?.items) && !Array.isArray(data?.results)) throw new Error('Not a Rippling board.');
      return readRippling(data, target.board);
    case 'recruitee':
      if (!Array.isArray(data?.offers)) throw new Error('Not a Recruitee board.');
      return readRecruitee(data, target.board);
    default:
      throw new Error(`No reader for ${target.ats}.`);
  }
}

// Boards in Greenhouse's EU data center are listed on the .eu hosted page.
// There is no separate EU boards API host (it does not resolve), so only
// the page is tried there.
const GREENHOUSE_EU_HOSTED = 'https://job-boards.eu.greenhouse.io';

async function readGreenhouseApi(body: string, target: Board, get: Get): Promise<BoardRead> {
  let data: any;
  try { data = JSON.parse(body); } catch { throw new Error('Board did not answer with JSON.'); }
  if (!Array.isArray(data?.jobs)) throw new Error('Not a Greenhouse board.');
  let name: string | null = null;
  try { name = JSON.parse(await get(`https://boards-api.greenhouse.io/v1/boards/${enc(target.board)}`))?.name ?? null; } catch { /* the name only helps matching */ }
  return readGreenhouse(data, target.board, name);
}

// Tries the EU hosted page and, when it misses too, throws one error naming
// what every route answered.
async function readGreenhouseEu(target: Board, get: Get, usMiss: Error): Promise<BoardRead> {
  const marker = new Error('');
  try { return await readGreenhousePages(target.board, get, marker, GREENHOUSE_EU_HOSTED); } catch (error) {
    const note = (error instanceof Error ? error.message : String(error)).replace(/^, and /, '').replace(/^the hosted board/, 'the EU hosted board');
    throw new Error(`${usMiss.message}, and ${note}`);
  }
}

// Reads the hosted Greenhouse board page, which lists each opening as a link
// to /{board}/jobs/{id} with the title and location in the link text. Pages
// hold up to 50 roles, so at most five are read.
export function readGreenhouseHtml(html: string, board: string, host = 'https://job-boards.greenhouse.io'): { roles: StartupRole[]; boardName: string | null; more: boolean } {
  const $ = load(html);
  const roles: StartupRole[] = [];
  const seen = new Set<string>();
  const pattern = new RegExp(`/${board.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/jobs/(\\d+)`, 'i');
  $('a[href]').each((_, el) => {
    const a = $(el);
    const href = a.attr('href') ?? '';
    const id = href.match(pattern)?.[1];
    if (!id || seen.has(id)) return;
    const parts = a.find('p, span, div').map((_, n) => $(n).clone().children().remove().end().text().replace(/\s+/g, ' ').trim()).get().filter(Boolean);
    const title = (parts[0] ?? a.text()).replace(/\s+/g, ' ').trim();
    if (!title) return;
    seen.add(id);
    const location = parts.find((p, i) => i > 0 && p !== title && !/^new$/i.test(p)) ?? '';
    const team = a.closest('[class*="department"]').find('h3, h2').first().text().replace(/\s+/g, ' ').trim() || null;
    roles.push({
      id: `greenhouse:${board}:${id}`,
      title,
      team,
      location: location || 'Not listed',
      remote: REMOTE_WORDS.test(location),
      employmentType: null,
      postedAt: null,
      url: `${host}/${enc(board)}/jobs/${id}`,
      payMin: null, payMax: null, currency: null, payInterval: null,
      summary: '',
    });
  });
  const boardName = $('title').first().text().replace(/^\s*(Jobs at|Current openings at)\s*/i, '').trim() || null;
  const more = $('a[href*="page="]').filter((_, el) => /next/i.test($(el).attr('aria-label') ?? $(el).text())).length > 0;
  return { roles, boardName, more };
}

async function readGreenhousePages(board: string, get: Get, apiError: Error, host = 'https://job-boards.greenhouse.io'): Promise<BoardRead> {
  const roles: StartupRole[] = [];
  let boardName: string | null = null;
  let pageNote = 'the hosted board listed no roles';
  for (let page = 1; page <= 5; page++) {
    let html: string;
    try { html = await get(`${host}/${enc(board)}${page > 1 ? `?page=${page}` : ''}`); } catch (error) {
      if (page === 1) pageNote = `the hosted board answered ${describe(error)}`;
      break;
    }
    if (page === 1) pageNote = `the hosted board page (${html.length} characters) listed no roles`;
    const read = readGreenhouseHtml(html, board, host);
    boardName ??= read.boardName;
    const before = roles.length;
    for (const r of read.roles) if (!roles.some(x => x.id === r.id)) roles.push(r);
    // Stop at the last page, or when a page number past the end repeats one.
    if (roles.length === before || (!read.more && read.roles.length < 50)) break;
  }
  if (!roles.length) throw new Error(`${apiError.message}, and ${pageNote}`);
  return { roles, boardName, text: '' };
}

const SKIP_SLUGS = new Set(['api', 'embed', 'v1', 'j', 'jobs', 'job', 'careers', 'apply', 'www', 'static', 'assets', 'widget', 'job_board', 'boards', 'platform', 'cdn', 'app', 'careers-page']);

// Finds job board links on a company's own careers page.
export function boardsInHtml(html: string): Board[] {
  const found: Board[] = [];
  const add = (ats: Ats, board: string | undefined) => {
    if (!board) return;
    const clean = decodeURIComponent(board).trim();
    if (!clean || SKIP_SLUGS.has(clean.toLowerCase())) return;
    if (!found.some(f => f.ats === ats && f.board.toLowerCase() === clean.toLowerCase())) found.push({ ats, board: clean });
  };
  const patterns: [Ats, RegExp][] = [
    ['ashby', /jobs\.ashbyhq\.com\/([^/"'?#\s<>\\]+)/gi],
    ['ashby', /ashbyhq\.com\/api\/non-user-graphql[^"']*organizationHostedJobsPageName["':\s]+([A-Za-z0-9_.-]+)/gi],
    ['greenhouse', /(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board(?:\/js)?\?for=)?([A-Za-z0-9_-]+)/gi],
    ['greenhouse', /boards-api\.greenhouse\.io\/v1\/boards\/([A-Za-z0-9_-]+)/gi],
    ['lever', /jobs\.lever\.co\/([A-Za-z0-9_.-]+)/gi],
    ['lever', /api\.lever\.co\/v0\/postings\/([A-Za-z0-9_.-]+)/gi],
    ['workable', /apply\.workable\.com\/([A-Za-z0-9_-]+)/gi],
    ['gem', /jobs\.gem\.com\/([A-Za-z0-9_-]+)/gi],
    ['teamtailor', /https?:\/\/([a-z0-9-]+)\.teamtailor\.com/gi],
    ['rippling', /ats\.rippling\.com\/([A-Za-z0-9_-]+)/gi],
    ['rippling', /api\.rippling\.com\/platform\/api\/ats\/v1\/board\/([A-Za-z0-9_-]+)/gi],
    ['recruitee', /https?:\/\/([a-z0-9-]+)\.recruitee\.com/gi],
    ['manatal', /(?:www\.)?careers-page\.com\/([A-Za-z0-9_-]+)/gi],
    ['manatal', /api\.manatal\.com\/open\/v3\/career-page\/([A-Za-z0-9_-]+)/gi],
  ];
  // A link to a Comeet hosted careers page names the board by company and uid.
  for (const m of html.matchAll(/(?:www\.)?comeet\.(?:com|co)\/jobs\/([A-Za-z0-9_-]+)\/([0-9A-F]{2}\.[0-9A-F]{2,5})/gi)) add('comeet', `www.comeet.com/jobs/${m[1]}/${m[2].toUpperCase()}`);
  for (const [ats, re] of patterns) for (const m of html.matchAll(re)) add(ats, m[1]);
  for (const wd of workdayBoardsIn(html)) add('workday', workdaySlug(wd));
  return found;
}
