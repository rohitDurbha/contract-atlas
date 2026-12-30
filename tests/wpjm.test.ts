import { describe, expect, it } from 'vitest';
import { collectSource } from '../server/adapters';
import { brandName, careerLinks, probeSource } from '../server/source-probe';
import { addedSourceConfig, SOURCES, type SourceConfig } from '../server/sources';
import { contractTypes, listingDescription, listingJob, readWordPress, wordpressApi, wordpressFeed } from '../server/wpjm-feed';
import { sourceLabel, type ProbeReport } from '../src/addSource';

const now = '2026-12-26T20:00:00.000Z';
const api = 'https://staffco.com/jobs/wp-json/';
const page = 'https://staffco.com/jobs/job-search/?_job_type_fscet=contract';
const source: SourceConfig = { id: 'staffco', company: 'StaffCo', provider: 'WordPress', url: page, country: 'US', contractOnly: true, api };
const types = [
  { id: 2, name: 'Full Time', slug: 'full-time', count: 700 },
  { id: 16, name: 'Temporary/Contract', slug: 'temporary-contract', count: 220 },
  { id: 18, name: 'Direct/Permanent', slug: 'direct-permanent', count: 200 },
  { id: 293, name: 'Temp to Hire', slug: 'temp-to-hire', count: 130 },
  { id: 3, name: 'Part Time', slug: 'part-time', count: 20 },
];
const names = new Map(types.map(t => [t.id, t.name]));
const body = '<h4><strong><a href="https://ats.example.com/apply/1">To Apply for this Job Click Here</a></strong></h4><div><h3>Position Overview</h3><p>Support identity and access management across a large enterprise estate for six months.</p></div>';
const row = (id: number, extra: Record<string, any> = {}) => ({
  id,
  date_gmt: '2026-12-23T21:32:26',
  link: `https://staffco.com/jobs/job/${id}-engineer/`,
  title: { rendered: 'Sr Active Directory Engineer &#8211; Identity' },
  content: { rendered: body },
  'job-types': [2, 16],
  meta: { _job_location: 'Chicago, Illinois', _filled: 0, _remote_position: 0, _job_salary: '', ...(extra.meta ?? {}) },
  ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'meta')),
});
const envelope = (rows: any[], total: number, pages: number) => JSON.stringify({ status: 200, headers: { 'X-WP-Total': total, 'X-WP-TotalPages': pages }, body: rows });

function site(listing: (page: number) => string, extra: Record<string, string> = {}) {
  const calls: string[] = [];
  const get = async (url: string) => {
    calls.push(url);
    if (url in extra) return extra[url];
    if (url.startsWith(`${api}wp/v2/job-types`)) return JSON.stringify(types);
    if (url.startsWith(`${api}wp/v2/job-listings`)) return listing(Number(new URL(url).searchParams.get('page')));
    throw new Error('Public source returned HTTP 404.');
  };
  return { get, calls };
}

describe('WP Job Manager sites', () => {
  it('finds the REST root WordPress links from the page, on the same site only', () => {
    expect(wordpressApi(`<link rel="https://api.w.org/" href="${api}" />`, page)).toBe(api);
    expect(wordpressApi('<link rel="https://api.w.org/" href="https://www.staffco.com/wp-json" />', page)).toBe('https://www.staffco.com/wp-json/');
    expect(wordpressApi('<link rel="https://api.w.org/" href="https://evil.example/wp-json/" />', page)).toBeNull();
    expect(wordpressApi('<link rel="https://api.w.org/" href="http://staffco.com/wp-json/" />', page)).toBeNull();
    expect(wordpressApi('<html><title>No WordPress</title></html>', page)).toBeNull();
  });

  it('treats only contract job types as contract work', () => {
    expect(contractTypes(types).map(t => t.name)).toEqual(['Temporary/Contract', 'Temp to Hire']);
  });

  it('keeps open contract listings and drops filled or permanent ones', () => {
    const job = listingJob(source, row(1), names, now)!;
    expect(job).toMatchObject({ id: 'staffco:1', title: 'Sr Active Directory Engineer – Identity', location: 'Chicago, Illinois', employmentType: 'Full Time, Temporary/Contract', postedAt: '2026-12-23T21:32:26.000Z', applyUrl: 'https://staffco.com/jobs/job/1-engineer/', provider: 'WordPress' });
    expect(job.description).toContain('Position Overview');
    expect(job.description).not.toMatch(/to apply for this job/i);
    expect(listingJob(source, row(2, { meta: { _filled: 1 } }), names, now)).toBeNull();
    expect(listingJob(source, row(3, { 'job-types': [2, 18] }), names, now)).toBeNull();
    expect(listingJob(source, row(4, { meta: { _remote_position: 1, _job_salary: '55', _job_salary_unit: 'HOUR', _job_salary_currency: 'USD' } }), names, now)).toMatchObject({ workMode: 'Remote', payMin: 55, payPeriod: 'hour', currency: 'USD' });
  });

  it('removes apply buttons but keeps paragraphs that merely mention applying', () => {
    const html = listingDescription('<p>Apply now</p><div class="job_application"><a>Apply</a></div><p>Apply now if you know Python and enjoy building data pipelines for analysts.</p>');
    expect(html).not.toContain('job_application');
    expect(html).toContain('enjoy building data pipelines');
    expect(html.match(/<p>/g)).toHaveLength(1);
  });

  it('asks only for contract job types and reads every page', async () => {
    const { get, calls } = site(n => envelope(n === 1 ? [row(1), row(2)] : [row(3)], 3, 2));
    const result = await wordpressFeed(source, now, get);
    expect(result).toMatchObject({ status: 'healthy', complete: true, advertisedCount: 3, retrievedCount: 3 });
    expect(result.jobs.map(j => j.sourceJobId)).toEqual(['1', '2', '3']);
    const listing = new URL(calls.find(c => c.includes('job-listings'))!);
    expect(listing.searchParams.get('job-types')).toBe('16,293');
    expect(listing.searchParams.get('_envelope')).toBe('1');
  });

  it('keeps what it read but is not complete when a page fails or the total moves', async () => {
    let r = await wordpressFeed(source, now, site(n => { if (n === 2) throw new Error('503'); return envelope([row(1)], 2, 2); }).get);
    expect(r.complete).toBe(false);
    expect(r.jobs).toHaveLength(1);
    r = await wordpressFeed(source, now, site(n => envelope([row(n)], n === 1 ? 2 : 3, 2)).get);
    expect(r.complete).toBe(false);
    expect(r.jobs).toHaveLength(2);
    r = await wordpressFeed(source, now, site(() => envelope([row(1)], 2, 2)).get);
    expect(r.complete).toBe(false);
  });

  it('reads nothing when no job type is contract work', async () => {
    const get = async (url: string) => url.includes('wp/v2/job-types') ? JSON.stringify(types.filter(t => [2, 18].includes(t.id))) : envelope([], 0, 0);
    const r = await readWordPress(source, api, get, now);
    expect(r).toMatchObject({ jobs: [], total: 0, complete: true });
  });

  it('collects a WordPress source through the refresh after checking robots.txt', async () => {
    const originalFetch = globalThis.fetch;
    const seen: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      seen.push(url);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /cache/\n');
      if (url.includes('wp/v2/job-types')) return new Response(JSON.stringify(types));
      return new Response(envelope([row(1)], 1, 1));
    }) as typeof fetch;
    try {
      const r = await collectSource(source, now);
      expect(r.message).toContain('WP Job Manager API');
      expect(r).toMatchObject({ status: 'healthy', complete: true });
      expect(r.jobs).toHaveLength(1);
      expect(seen[0]).toBe('https://staffco.com/robots.txt');
    } finally { globalThis.fetch = originalFetch; }
  });
});

describe('checking a WordPress job board link', () => {
  const html = `<html><head><meta property="og:site_name" content="StaffCo"><link rel="https://api.w.org/" href="${api}" /></head><body><a href="https://staffco.com/jobs/job/1-engineer/">Engineer</a></body></html>`;

  it('passes a WP Job Manager page that has no JobPosting data', async () => {
    const { get } = site(() => envelope([row(1), row(2), row(3, { 'job-types': [2] })], 250, 3), { [page]: html, 'https://staffco.com/robots.txt': 'User-agent: *\nDisallow: /cache/\n' });
    const r = await probeSource({ url: page }, { get, now, existing: SOURCES });
    expect(r.ok).toBe(true);
    expect(r.source).toEqual({ id: 'staffco', company: 'StaffCo', provider: 'WordPress', url: page, country: 'US', api, addedAt: now });
    expect(r).toMatchObject({ api: `${api}wp/v2/job-listings`, totalRoles: 3, contractRoles: 2, describedRoles: 2 });
    expect(r.message).toBe('StaffCo can be added. Its WP Job Manager board lists 250 contract roles. The check read the first 3, and the refresh reads them all.');
    expect(r.checks.every(c => c.ok)).toBe(true);
    expect(r.checks.find(c => c.name === 'Contract job types')?.detail).toContain('Temporary/Contract, Temp to Hire');
    expect(sourceLabel(r as unknown as ProbeReport)).toBe('WP Job Manager board');
  });

  it('falls back to the page check when the WordPress site has no job board API', async () => {
    const get = async (url: string) => {
      if (url === page) return html;
      if (url.endsWith('/robots.txt')) return '';
      throw new Error('Public source returned HTTP 404.');
    };
    const r = await probeSource({ url: page }, { get, now, existing: SOURCES });
    expect(r.ok).toBe(false);
    expect(r.checks.at(-1)).toMatchObject({ name: 'Job listing found', ok: false });
  });

  it('refuses a board that is already a source', async () => {
    const { get } = site(() => envelope([row(1)], 1, 1), { [page]: html, 'https://staffco.com/robots.txt': '' });
    const r = await probeSource({ url: 'https://staffco.com/jobs/other-search/' }, { get: async url => get(url === 'https://staffco.com/jobs/other-search/' ? page : url), now, existing: [...SOURCES, source] });
    expect(r.ok).toBe(false);
    // Another page on the same site is caught before anything is fetched.
    expect(r.message).toBe('StaffCo is already in the source directory, read from another page on the same site.');
  });
});

describe('WordPress entries in added-sources.json', () => {
  const entry = { id: 'staffco', company: 'StaffCo', provider: 'WordPress', url: page, country: 'US', api, addedAt: now };
  it('loads a valid entry with its REST root', () => {
    expect(addedSourceConfig(entry)).toMatchObject({ provider: 'WordPress', api, contractOnly: true });
  });
  it('rejects a missing, foreign or plain http REST root', () => {
    expect(addedSourceConfig({ ...entry, api: undefined })).toBeNull();
    expect(addedSourceConfig({ ...entry, api: 'https://evil.example/wp-json/' })).toBeNull();
    expect(addedSourceConfig({ ...entry, api: 'http://staffco.com/jobs/wp-json/' })).toBeNull();
    expect(addedSourceConfig({ ...entry, api: 'https://staffco.com/jobs/wp-json/?rest_route=x' })).toBeNull();
  });
});

describe('finding the job listing by itself', () => {
  const robots = 'User-agent: *\nDisallow: /cache/\n';
  const fetcher = (pages: Record<string, string>) => async (url: string) => {
    if (url in pages) return pages[url];
    if (url.endsWith('/robots.txt')) return robots;
    throw new Error('Public source returned HTTP 404.');
  };

  it('ranks same-site careers links and skips other sites and single job pages', () => {
    const html = '<a href="/about">About</a><a href="https://jobs.acme.com/search">Search jobs</a><a href="/careers">Careers</a><a href="https://twitter.com/acme">Jobs on X</a><a href="/jobs/1234-data-engineer">Data Engineer</a>';
    expect(careerLinks(html, 'https://www.acme.com/')).toEqual(['https://jobs.acme.com/search', 'https://www.acme.com/careers']);
  });

  it('follows a careers link from a home page to the board it links', async () => {
    const gh = JSON.stringify({ jobs: [{ id: 7, title: 'Data Analyst (Contract)', location: { name: 'Remote' }, absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/7', content: '&lt;p&gt;Build dashboards for the finance team over a six month engagement.&lt;/p&gt;' }] });
    const get = fetcher({
      'https://acme.com/': '<html><head><title>Acme</title></head><body><a href="/careers">Careers</a></body></html>',
      'https://acme.com/careers': '<html><body><a href="https://job-boards.greenhouse.io/acme">See open roles</a></body></html>',
      'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true': gh,
      'https://boards-api.greenhouse.io/v1/boards/acme': JSON.stringify({ name: 'Acme' }),
    });
    const r = await probeSource({ url: 'https://acme.com/' }, { get, now, existing: SOURCES });
    expect(r.ok).toBe(true);
    expect(r.source).toMatchObject({ provider: 'Board', ats: 'greenhouse', board: 'acme', url: 'https://acme.com/careers' });
    expect(r.checks.find(c => c.name === 'Followed a careers link')?.detail).toContain('https://acme.com/careers');
  });

  it('tries the site root API on a WordPress page that does not link one', async () => {
    const root = 'https://staffco.com/wp-json/';
    const get = async (url: string) => {
      if (url === 'https://staffco.com/openings') return '<html><head><link rel="stylesheet" href="/wp-content/themes/x/style.css"><title>StaffCo | Openings</title></head></html>';
      if (url.endsWith('/robots.txt')) return robots;
      if (url.startsWith(`${root}wp/v2/job-types`)) return JSON.stringify(types);
      if (url.startsWith(`${root}wp/v2/job-listings`)) return envelope([row(1)], 1, 1);
      throw new Error('Public source returned HTTP 404.');
    };
    const r = await probeSource({ url: 'https://staffco.com/openings' }, { get, now, existing: SOURCES });
    expect(r.ok).toBe(true);
    expect(r.source).toMatchObject({ provider: 'WordPress', api: root, company: 'StaffCo' });
  });

  it('accepts a listing page whose job pages carry JobPosting data', async () => {
    const posting = { '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Payroll Specialist', employmentType: 'TEMPORARY', url: 'https://temps.com/jobs/101-payroll-specialist', datePosted: '2026-12-20', description: '<p>Process weekly payroll for three client sites during the busy season.</p>' };
    const get = fetcher({
      'https://temps.com/search': '<html><head><title>Temps Inc | Search</title></head><body><a href="/jobs/101-payroll-specialist">Payroll Specialist</a></body></html>',
      'https://temps.com/jobs/101-payroll-specialist': `<script type="application/ld+json">${JSON.stringify(posting)}</script>`,
    });
    const r = await probeSource({ url: 'https://temps.com/search' }, { get, now, existing: SOURCES });
    expect(r).toMatchObject({ ok: true, contractRoles: 1, describedRoles: 1 });
    expect(r.source).toMatchObject({ provider: 'Web', company: 'Temps Inc', url: 'https://temps.com/search' });
  });

  it('notices a portal of a provider Nautilus already reads', async () => {
    const collect = async (s: SourceConfig) => ({ jobs: [], status: 'healthy' as const, complete: true, advertisedCount: 0, message: `Magnit public board for ${s.company}` });
    const get = fetcher({ 'https://globex.com/contractors': '<a href="https://globex.willhire.co/jobs">Contract roles</a>' });
    const r = await probeSource({ url: 'https://globex.com/contractors', company: 'Globex' }, { get, now, existing: SOURCES, collect });
    expect(r.ok).toBe(true);
    expect(r.source).toMatchObject({ provider: 'Magnit', url: 'https://globex.willhire.co/jobs' });
  });
});

describe('naming a source without a company name', () => {
  it('finds the brand in site names and titles', () => {
    expect(brandName('Nationwide Staffing Agency | Temp &amp; Permanent Placement | Executive Search | Beacon Hill')).toBe('Beacon Hill');
    expect(brandName('Careers | Acme')).toBe('Acme');
    expect(brandName('Acme | Jobs')).toBe('Acme');
    expect(brandName('Careers at Globex - Open roles')).toBe('Globex');
    expect(brandName('Initech')).toBe('Initech');
    expect(brandName('Careers')).toBeNull();
  });
});
