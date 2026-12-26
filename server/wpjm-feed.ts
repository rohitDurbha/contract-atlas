// Reader for WordPress sites that run WP Job Manager, the job board plugin
// many staffing firms use. The plugin publishes every listing through the
// site's public, read-only REST API at wp-json/wp/v2/job-listings, so the
// roles come from that API with their full text and job types. Only job types
// that name contract work are requested, and each role's own types are checked
// again before it joins the feed.
import { load } from 'cheerio/slim';
import type { Job } from '../src/types.js';
import type { Collection } from './adapters.js';
import type { SourceConfig } from './sources.js';
import { isContractRole } from './board-feed.js';
import { makeJob, money, workMode } from './normalize.js';

type Reader = (url: string) => Promise<string>;
type Row = Record<string, any>;
export interface JobType { id: number; name: string; slug: string; count: number }

const PER_PAGE = 100;
// 40 pages of 100 is far beyond any staffing board seen so far, and keeps a
// broken pager from turning into an endless crawl.
const MAX_PAGES = 40;
const FIELDS = 'id,date_gmt,link,title,content,meta,job-types';

/** The site's REST root from the link WordPress adds to every page, such as
 * https://bhsg.com/jobs/wp-json/. Only a root on the page's own host counts. */
export function wordpressApi(html: string, pageUrl: string): string | null {
  const $ = load(html);
  const href = $('link[rel="https://api.w.org/"]').attr('href')?.trim();
  if (!href) return null;
  try {
    const api = new URL(href, pageUrl), page = new URL(pageUrl);
    if (api.protocol !== 'https:' || api.hostname.replace(/^www\./, '') !== page.hostname.replace(/^www\./, '')) return null;
    if (!/\/wp-json\/?$/.test(api.pathname)) return null;
    api.search = ''; api.hash = '';
    if (!api.pathname.endsWith('/')) api.pathname += '/';
    return api.href;
  } catch { return null; }
}

function envelope(text: string): { rows: Row[]; total: number; pages: number } {
  const value = JSON.parse(text);
  const total = Number(value?.headers?.['X-WP-Total']), pages = Number(value?.headers?.['X-WP-TotalPages']);
  if (value?.status !== 200 || !Array.isArray(value.body) || !Number.isInteger(total) || total < 0 || !Number.isInteger(pages) || pages < 0) {
    throw new Error('The WordPress job listing API did not answer with a page of listings.');
  }
  return { rows: value.body, total, pages };
}

/** Every job type the board defines. Throws when the site has no WP Job Manager API. */
export async function readJobTypes(api: string, read: Reader): Promise<JobType[]> {
  const value = JSON.parse(await read(`${api}wp/v2/job-types?per_page=100&_fields=id,name,slug,count`));
  if (!Array.isArray(value)) throw new Error('The site has no public WP Job Manager job types.');
  return value
    .filter(t => Number.isInteger(t?.id) && typeof t?.name === 'string')
    .map(t => ({ id: t.id, name: decode(t.name), slug: String(t.slug ?? ''), count: Number(t.count) || 0 }));
}

/** Job types that name contract work, such as Temporary/Contract or Temp to Hire. */
export function contractTypes(types: JobType[]): JobType[] {
  return types.filter(t => isContractRole({ title: '', employmentType: t.name }));
}

function decode(text: string): string {
  return load(`<p>${text}</p>`)('p').text().replace(/\s+/g, ' ').trim();
}

// WP Job Manager themes put an apply button or link at the top or bottom of
// the post text. It is a call to action, not part of the description.
const APPLY_LINE = /^(?:to apply for this job|apply for (?:this )?job|apply now|apply here|click here to apply)(?: click here| here| online| today)?[\s.!:]*$/i;
export function listingDescription(html: string): string {
  const $ = load(html);
  $('.job_application, .application, .job-manager-application-wrapper, script, style, form').remove();
  $('h1, h2, h3, h4, h5, h6, p, div').each((_, el) => {
    const node = $(el);
    if (!node.children('p, div, ul, ol, table').length && APPLY_LINE.test(node.text().replace(/\s+/g, ' ').trim())) node.remove();
  });
  return $.root().html() ?? '';
}

function salaryPeriod(unit: unknown): string | null {
  const u = String(unit ?? '').toLowerCase();
  return u.startsWith('hour') ? 'hour' : u.startsWith('year') ? 'year' : u.startsWith('month') ? 'month' : u.startsWith('week') ? 'week' : u.startsWith('day') ? 'day' : null;
}

/** Turns one listing into a feed job. Null when it is filled, not contract
 * work, or lacks a title or an https link. */
export function listingJob(source: SourceConfig, row: Row, names: Map<number, string>, now: string): Job | null {
  const meta = row.meta && typeof row.meta === 'object' ? row.meta : {};
  if (String(meta._filled ?? '0') === '1') return null;
  const type = (Array.isArray(row['job-types']) ? row['job-types'] : []).map((id: number) => names.get(id)).filter(Boolean).join(', ');
  const title = decode(String(row.title?.rendered ?? ''));
  if (!isContractRole({ title, employmentType: type })) return null;
  const location = String(meta._job_location ?? '').trim();
  const remote = String(meta._remote_position ?? '0') === '1';
  const salary = String(meta._job_salary ?? '').trim();
  return makeJob(source, {
    sourceJobId: String(row.id ?? ''),
    title,
    applyUrl: String(row.link ?? ''),
    description: listingDescription(String(row.content?.rendered ?? '')),
    location,
    employmentType: type || 'Contract',
    workMode: remote ? 'Remote' : workMode(location),
    postedAt: typeof row.date_gmt === 'string' && !row.date_gmt.startsWith('0000') ? `${row.date_gmt}Z` : null,
    payMin: salary ? money(salary) : null,
    payPeriod: salary ? salaryPeriod(meta._job_salary_unit) : null,
    currency: salary ? String(meta._job_salary_currency ?? '') || null : null,
  }, now);
}

export interface WordPressRead {
  jobs: Job[];
  /** Contract listings the API advertised and the number read back. */
  total: number;
  retrieved: number;
  complete: boolean;
  types: JobType[];
  contract: JobType[];
  rows: Row[];
}

/** Reads every contract listing from a WP Job Manager site's REST API. */
export async function readWordPress(source: SourceConfig, api: string, read: Reader, now: string, limitPages = MAX_PAGES): Promise<WordPressRead> {
  const types = await readJobTypes(api, read);
  const contract = contractTypes(types);
  const names = new Map(types.map(t => [t.id, t.name]));
  if (!contract.length) return { jobs: [], total: 0, retrieved: 0, complete: true, types, contract, rows: [] };
  const ids = contract.map(t => t.id).join(',');
  const url = (page: number) => `${api}wp/v2/job-listings?job-types=${ids}&per_page=${PER_PAGE}&page=${page}&orderby=date&order=desc&_fields=${FIELDS}&_envelope=1`;
  const first = envelope(await read(url(1)));
  const { total, pages } = first;
  const rows = [...first.rows];
  let complete = pages <= MAX_PAGES;
  for (let n = 2; n <= Math.min(pages, limitPages); n++) {
    try {
      const page = envelope(await read(url(n)));
      // A total that moves mid-read means a role was posted or closed, so the
      // rows can shift between pages. They are kept but not called complete.
      if (page.total !== total || page.pages !== pages) complete = false;
      rows.push(...page.rows);
    } catch { complete = false; break; }
  }
  if (pages > limitPages) complete = false;
  const seen = new Set<string>();
  const jobs: Job[] = [];
  for (const row of rows) {
    const id = String(row?.id ?? '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const job = listingJob(source, row, names, now);
    if (job) jobs.push(job);
  }
  complete &&= seen.size >= total;
  return { jobs, total, retrieved: seen.size, complete, types, contract, rows };
}

/** The refresh's collector for a WordPress source. */
export async function wordpressFeed(source: SourceConfig, now: string, read: Reader): Promise<Collection> {
  const api = source.api;
  if (!api) throw new Error('The WordPress source has no API address.');
  const result = await readWordPress(source, api, read, now);
  const typeNames = result.contract.map(t => t.name).join(', ') || 'none';
  return {
    jobs: result.jobs,
    status: 'healthy',
    complete: result.complete,
    advertisedCount: result.total,
    retrievedCount: result.retrieved,
    message: `WP Job Manager API: ${result.jobs.length} contract roles from ${result.retrieved} of ${result.total} listings in the job types ${typeNames}. ${result.complete ? 'Every listing page verified.' : 'Coverage incomplete; previous listings retained.'}`,
  };
}
