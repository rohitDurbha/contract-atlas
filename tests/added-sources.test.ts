import { afterEach, describe, expect, it, vi } from 'vitest';
import { boardFeed, boardJobs, isContractRole } from '../server/board-feed';
import { collectSource, type Collection } from '../server/adapters';
import { addedSourceConfig, BUILT_IN_SOURCE_IDS, SOURCES, type SourceConfig } from '../server/sources';
import { linkProblem, probeSource } from '../server/source-probe';
import { clientKey, createSourceSubmitHandler, passcodeMatches } from '../server/source-submit';
import { createSafeGet, privateAddress } from '../server/safe-fetch';
import { readAshby, readGreenhouse, readLever } from '../server/startups/boards';
import { reportCounts, sourceLabel, submitBody } from '../src/addSource';
import { reportMarkdown } from '../scripts/add-source';

const now = '2026-12-12T12:00:00.000Z';
const ashbyBoard = {
  jobs: [
    { id: 'a1', title: 'Data Engineer', employmentType: 'Contract', location: 'Remote - US', isRemote: true, publishedAt: '2026-12-01T00:00:00Z', jobUrl: 'https://jobs.ashbyhq.com/acme/a1', descriptionHtml: '<h3>Responsibilities</h3><ul><li>Build pipelines</li><li>Own dbt models</li></ul><p>We use Python and SQL every day across the data platform team.</p>', compensation: { summaryComponents: [{ compensationType: 'Hourly', minValue: 70, maxValue: 90, currencyCode: 'USD', interval: '1 HOUR' }] } },
    { id: 'a2', title: 'Staff Software Engineer', employmentType: 'FullTime', location: 'New York', jobUrl: 'https://jobs.ashbyhq.com/acme/a2', descriptionHtml: '<p>A permanent role building the product with a long description that runs past eighty characters.</p>' },
    { id: 'a3', title: 'Contract Manager', employmentType: 'FullTime', location: 'Austin', jobUrl: 'https://jobs.ashbyhq.com/acme/a3', descriptionHtml: '<p>Negotiates vendor agreements.</p>' },
  ],
};
const source = (extra: Partial<SourceConfig> = {}): SourceConfig => ({ id: 'acme', company: 'Acme', provider: 'Board', url: 'https://jobs.ashbyhq.com/acme', country: 'US', contractOnly: true, ats: 'ashby', board: 'acme', ...extra });

function web(pages: Record<string, string>) {
  const calls: string[] = [];
  const get = async (url: string) => {
    calls.push(url);
    if (url in pages) return pages[url];
    throw new Error('Public source returned HTTP 404.');
  };
  return { get, calls };
}

describe('contract roles on public boards', () => {
  it('trusts a listed employment type and falls back to the title', () => {
    expect(isContractRole({ title: 'Data Engineer', employmentType: 'Contract' })).toBe(true);
    expect(isContractRole({ title: 'Designer', employmentType: 'Temporary' })).toBe(true);
    expect(isContractRole({ title: 'Data Engineer', employmentType: 'Full time' })).toBe(false);
    expect(isContractRole({ title: 'Contract Manager', employmentType: 'Full time' })).toBe(false);
    expect(isContractRole({ title: 'Data Engineer (Contract-to-hire)', employmentType: 'Full time' })).toBe(true);
    expect(isContractRole({ title: 'Data Engineer (Contract)', employmentType: null })).toBe(true);
    expect(isContractRole({ title: 'Contract Manager', employmentType: null })).toBe(false);
    expect(isContractRole({ title: 'Data Engineer', employmentType: null })).toBe(false);
  });

  it('stores a full time contract-to-hire role under a type the feed shows', () => {
    const read = readAshby({ jobs: [{ id: 'c1', title: 'Analyst (Contract-to-hire)', employmentType: 'FullTime', location: 'Remote', jobUrl: 'https://jobs.ashbyhq.com/acme/c1', descriptionHtml: '<p>Six months, then a permanent offer for the right person on the team.</p>' }] }, 'acme');
    const [job] = boardJobs(source(), read, now);
    expect(job.employmentType).toBe('Contract to hire');
  });

  it('keeps the full description structure and only contract roles', () => {
    const jobs = boardJobs(source(), readAshby(ashbyBoard, 'acme'), now);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ id: 'acme:a1', sourceId: 'acme', company: 'Acme', provider: 'Board', title: 'Data Engineer', workMode: 'Remote', employmentType: 'Contract', payMin: 70, payMax: 90, payPeriod: 'hour', currency: 'USD', postedAt: '2026-12-01T00:00:00.000Z', applyUrl: 'https://jobs.ashbyhq.com/acme/a1' });
    expect(jobs[0].description).toContain('Responsibilities\n');
    expect(jobs[0].description).toContain('• Build pipelines');
    expect(jobs[0].skills).toEqual(expect.arrayContaining(['Python', 'SQL']));
  });

  it('reads full descriptions from Greenhouse and Lever', () => {
    const gh = readGreenhouse({ jobs: [{ id: 5, title: 'Analyst (Contract)', location: { name: 'Remote' }, absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/5', content: '&lt;p&gt;Intro&lt;/p&gt;&lt;ul&gt;&lt;li&gt;One&lt;/li&gt;&lt;/ul&gt;' }] }, 'acme', null);
    expect(gh.roles[0].description).toBe('<p>Intro</p><ul><li>One</li></ul>');
    const lever = readLever([{ id: 'l1', text: 'Engineer', hostedUrl: 'https://jobs.lever.co/acme/l1', categories: { commitment: 'Contractor' }, description: '<p>Hello</p>', lists: [{ text: 'You will', content: '<li>Ship</li>' }], additional: '<p>Bye</p>' }], 'acme');
    expect(lever.roles[0].description).toContain('<h3>You will</h3><ul><li>Ship</li></ul>');
    const [job] = boardJobs(source({ ats: 'lever', board: 'acme' }), lever, now);
    expect(job.description).toBe('Hello\n\nYou will\n\n• Ship\n\nBye');
  });

  it('collects a Board source as a complete feed with real counts', async () => {
    const { get } = web({ 'https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true': JSON.stringify(ashbyBoard) });
    const result = await boardFeed(source(), now, get);
    expect(result).toMatchObject({ status: 'healthy', complete: true, advertisedCount: 1, retrievedCount: 1, message: 'Ashby public board: 1 contract role out of 3 open roles.' });
  });

  it('routes Board sources through the board reader in the collector', async () => {
    const fetchMock = vi.fn(async (url: string) => url.startsWith('https://api.ashbyhq.com/') ? new Response(JSON.stringify(ashbyBoard)) : new Response('nope', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const result = await collectSource(source(), now);
      expect(result.status).toBe('healthy');
      expect(result.jobs.map(j => j.id)).toEqual(['acme:a1']);
      expect(fetchMock.mock.calls.map(c => String(c[0]))).toEqual(['https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true']);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('added-sources.json entries', () => {
  const entry = { id: 'acme', company: 'Acme', provider: 'Board', url: 'https://jobs.ashbyhq.com/acme', country: 'US', ats: 'ashby', board: 'acme', addedAt: now };
  it('turns a valid entry into a contract-only source', () => {
    expect(addedSourceConfig(entry)).toMatchObject({ id: 'acme', provider: 'Board', contractOnly: true, ats: 'ashby', board: 'acme' });
    expect(addedSourceConfig({ ...entry, provider: 'Web', ats: undefined, board: undefined })).toMatchObject({ provider: 'Web' });
  });
  it('skips malformed entries and ids already taken', () => {
    expect(addedSourceConfig({ ...entry, url: 'http://jobs.ashbyhq.com/acme' })).toBeNull();
    expect(addedSourceConfig({ ...entry, id: 'Bad Id' })).toBeNull();
    expect(addedSourceConfig({ ...entry, id: 'meta' })).toBeNull();
    expect(addedSourceConfig({ ...entry, ats: 'taleo' })).toBeNull();
    // Workday is a reader now, but only for a board named by host, tenant and site.
    expect(addedSourceConfig({ ...entry, ats: 'workday' })).toBeNull();
    expect(addedSourceConfig({ ...entry, provider: 'Insight Global' })).toBeNull();
    expect(addedSourceConfig(null)).toBeNull();
    // Retired ids are left out of the API, which would fail the refresh's registry check.
    expect(addedSourceConfig({ ...entry, id: 'workday' })).toBeNull();
  });
  it('runs the tests on the built-in sources only', () => {
    expect(SOURCES).toHaveLength(BUILT_IN_SOURCE_IDS.size);
  });
});

describe('checking a link', () => {
  const ashbyApi = 'https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true';

  it('rejects links that are not public https addresses', () => {
    expect(linkProblem('http://example.com/jobs')).toBe('Only https links can be added.');
    expect(linkProblem('https://10.0.0.1/jobs')).toBe('Use the site name, not an IP address.');
    expect(linkProblem('https://[::1]/jobs')).toBe('Use the site name, not an IP address.');
    expect(linkProblem('https://localhost/jobs')).toBe('Only public websites can be added.');
    expect(linkProblem('https://example.com:8443/jobs')).toBe('Links with a custom port cannot be added.');
    expect(linkProblem('not a link')).toBe('That is not a valid link.');
    expect(linkProblem('https://jobs.ashbyhq.com/acme')).toBeNull();
  });

  it('passes a direct board link and shows parsed samples', async () => {
    const { get, calls } = web({ [ashbyApi]: JSON.stringify(ashbyBoard) });
    const r = await probeSource({ url: 'https://jobs.ashbyhq.com/acme', company: 'Acme Corp' }, { get, now, existing: SOURCES });
    expect(r.ok).toBe(true);
    expect(r.source).toEqual({ id: 'acme-corp', company: 'Acme Corp', provider: 'Board', url: 'https://jobs.ashbyhq.com/acme', country: 'US', ats: 'ashby', board: 'acme', addedAt: now });
    expect(r).toMatchObject({ api: ashbyApi, totalRoles: 3, contractRoles: 1, describedRoles: 2 });
    expect(r.checks.every(c => c.ok)).toBe(true);
    expect(r.samples.map(s => [s.title, s.contract])).toEqual([['Data Engineer', true], ['Staff Software Engineer', false], ['Contract Manager', false]]);
    expect(r.samples[0].description).toContain('• Own dbt models');
    expect(calls).toEqual([ashbyApi]);
  });

  it('finds the board linked from a careers page and names the company', async () => {
    const page = '<html><head><meta property="og:site_name" content="Globex"><title>Careers</title></head><body><a href="https://job-boards.greenhouse.io/globex">Open roles</a></body></html>';
    const gh = JSON.stringify({ jobs: [{ id: 9, title: 'QA Tester (Contract)', location: { name: 'Remote' }, absolute_url: 'https://job-boards.greenhouse.io/globex/jobs/9', content: '&lt;p&gt;Test the release candidates before every launch across web and mobile.&lt;/p&gt;' }] });
    const { get } = web({ 'https://globex.com/careers': page, 'https://boards-api.greenhouse.io/v1/boards/globex/jobs?content=true': gh, 'https://boards-api.greenhouse.io/v1/boards/globex': JSON.stringify({ name: 'Globex  Corp ' }) });
    const r = await probeSource({ url: 'https://globex.com/careers' }, { get, now, existing: SOURCES });
    expect(r.ok).toBe(true);
    expect(r.source).toMatchObject({ id: 'globex-corp', company: 'Globex Corp', provider: 'Board', ats: 'greenhouse', board: 'globex', url: 'https://globex.com/careers' });
    expect(r.checks.find(c => c.name === 'Job listing found')?.detail).toBe('Found Greenhouse board globex from a link on the page.');
  });

  it('accepts a page with JobPosting structured data', async () => {
    const posting = { '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Contract Recruiter', employmentType: 'CONTRACTOR', url: 'https://initech.com/jobs/1', datePosted: '2026-12-10', description: '<p>Source and screen candidates for our engineering teams across three offices.</p>', jobLocation: { address: { addressLocality: 'Austin', addressRegion: 'TX', addressCountry: 'US' } } };
    const page = `<html><head><title>Initech | Jobs</title><script type="application/ld+json">${JSON.stringify(posting)}</script></head></html>`;
    const { get } = web({ 'https://initech.com/jobs': page });
    const r = await probeSource({ url: 'https://initech.com/jobs' }, { get, now, existing: SOURCES });
    expect(r).toMatchObject({ ok: true, totalRoles: 1, contractRoles: 1, describedRoles: 1 });
    expect(r.source).toMatchObject({ id: 'initech', company: 'Initech', provider: 'Web' });
  });

  it('reads a portal of a provider Nautilus already supports', async () => {
    const collect = vi.fn(async (s: SourceConfig): Promise<Collection> => ({ jobs: [], status: 'healthy', complete: true, advertisedCount: 0, message: `Magnit public board for ${s.company}` }));
    const r = await probeSource({ url: 'https://hooli.willhire.co/jobs', company: 'Hooli' }, { get: web({}).get, now, existing: SOURCES, collect });
    expect(r.ok).toBe(true);
    expect(r.source).toMatchObject({ id: 'hooli', provider: 'Magnit', url: 'https://hooli.willhire.co/jobs' });
    expect(collect.mock.calls[0][0]).toMatchObject({ provider: 'Magnit', contractOnly: true });
  });

  it('never gives a new source a retired id', async () => {
    const board = { jobs: [{ id: 'w1', title: 'Engineer (Contract)', location: 'Remote', jobUrl: 'https://jobs.ashbyhq.com/workday/w1', descriptionHtml: '<p>Contract engineering work on the integration platform for six months.</p>' }] };
    const { get } = web({ 'https://api.ashbyhq.com/posting-api/job-board/workday?includeCompensation=true': JSON.stringify(board) });
    const r = await probeSource({ url: 'https://jobs.ashbyhq.com/workday', company: 'Workday' }, { get, now, existing: SOURCES });
    expect(r.source?.id).toBe('workday-2');
  });

  it('refuses links that are already sources', async () => {
    const r = await probeSource({ url: 'https://us.meta.talentnet.community/jobs/search/' }, { get: web({}).get, now, existing: SOURCES });
    expect(r).toMatchObject({ ok: false, message: 'Meta is already in the source directory.' });
    const existing = [...SOURCES, source()];
    const again = await probeSource({ url: 'https://jobs.ashbyhq.com/ACME/' }, { get: web({}).get, now, existing });
    expect(again.ok).toBe(false);
    expect(again.message).toBe('Acme is already in the source directory.');
  });

  it('refuses a board the Full-time collector already reads, since its contract roles are already on Contract', async () => {
    const boardsInUse = [{ ats: 'greenhouse', slug: 'acmecorp', company: 'Acme Corp', roles: 3 }];
    const r = await probeSource({ url: 'https://job-boards.greenhouse.io/AcmeCorp' }, { get: web({}).get, now, existing: SOURCES, boardsInUse });
    expect(r).toMatchObject({ ok: false, message: 'Acme Corp is already covered, because Nautilus reads its Greenhouse board every hour. 3 of its roles are on the Full-time page right now.' });
    // A board with nothing that fits the Full-time rules says so, so it does not look missing.
    const quiet = await probeSource({ url: 'https://job-boards.greenhouse.io/AcmeCorp' }, { get: web({}).get, now, existing: SOURCES, boardsInUse: [{ ...boardsInUse[0], roles: 0 }] });
    expect(quiet.message).toBe('Acme Corp is already covered, because Nautilus reads its Greenhouse board every hour. None of its roles fit the Full-time page right now, which lists entry and mid-level roles in the US or remote posted in the last week.');
    expect(r.checks.find(c => c.name === 'Not already a source')).toMatchObject({ ok: false });
    // A careers page that embeds that board is caught the same way.
    const page = '<html><title>Careers at Acme Corp</title><a href="https://boards.greenhouse.io/acmecorp">Open roles</a></html>';
    const viaPage = await probeSource({ url: 'https://acme.example/careers' }, { get: web({ 'https://acme.example/careers': page, 'https://acme.example/robots.txt': '' }).get, now, existing: SOURCES, boardsInUse });
    expect(viaPage.ok).toBe(false);
    expect(viaPage.message).toMatch(/already covered/);
  });

  it('refuses another page on a careers site that is already a source, but not on shared board hosts', async () => {
    const existing = [...SOURCES, { ...source(), id: 'umbrella', company: 'Umbrella', provider: 'Recipe' as const, url: 'https://umbrella.com/careers', ats: undefined, board: undefined }];
    const r = await probeSource({ url: 'https://www.umbrella.com/jobs/search' }, { get: web({}).get, now, existing });
    expect(r).toMatchObject({ ok: false, message: 'Umbrella is already in the source directory, read from another page on the same site.' });
    const shared = [...SOURCES, { ...source(), id: 'initech', company: 'Initech', provider: 'Recipe' as const, url: 'https://jobs.jobvite.com/initech/jobs', ats: undefined, board: undefined }];
    const other = await probeSource({ url: 'https://jobs.jobvite.com/hooli/jobs' }, { get: web({ 'https://jobs.jobvite.com/robots.txt': '' }).get, now, existing: shared });
    expect(other.message).not.toMatch(/already in the source directory/);
  });

  it('explains why a link fails', async () => {
    const disallowed = await probeSource({ url: 'https://umbrella.com/careers' }, { get: web({ 'https://umbrella.com/robots.txt': 'User-agent: *\nDisallow: /careers' }).get, now, existing: SOURCES });
    expect(disallowed.message).toBe('The site asks automated tools not to read this page, so it cannot be added.');
    const empty = await probeSource({ url: 'https://jobs.ashbyhq.com/quiet' }, { get: web({ 'https://api.ashbyhq.com/posting-api/job-board/quiet?includeCompensation=true': '{"jobs":[]}' }).get, now, existing: SOURCES });
    expect(empty).toMatchObject({ ok: false, message: 'The Ashby board answered but lists no open roles, so there is nothing to check yet.' });
    const missing = await probeSource({ url: 'https://jobs.lever.co/gone' }, { get: web({}).get, now, existing: SOURCES });
    expect(missing.ok).toBe(false);
    expect(missing.message).toContain('Lever board gone answered Public source returned HTTP 404.');
    const plain = await probeSource({ url: 'https://plain.com/careers' }, { get: web({ 'https://plain.com/careers': '<html><body>Email us</body></html>' }).get, now, existing: SOURCES });
    expect(plain.message).toBe('No public job board or structured job data was found at this link or on the careers pages it links to. Try the link to the company’s job board instead.');
    const down = await probeSource({ url: 'https://down.com/careers' }, { get: web({}).get, now, existing: SOURCES });
    expect(down.message).toBe('The page did not answer (Public source returned HTTP 404.).');
  });

  it('writes a readable run summary', () => {
    const md = reportMarkdown({ ok: false, url: 'https://x.com', message: 'No board.', source: null, api: null, totalRoles: 0, contractRoles: 0, describedRoles: 0, checks: [{ name: 'Page answered', ok: true, detail: 'a | b' }], samples: [] });
    expect(md).toContain('## The link did not pass the check');
    expect(md).toContain('| Page answered | Passed | a \\| b |');
  });
});

describe('the checker fetch', () => {
  it('knows which addresses are private', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', 'not-an-ip']) expect(privateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '104.16.1.1', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) expect(privateAddress(ip), ip).toBe(false);
  });

  it('refuses hosts that resolve to private addresses and redirects that lead to them', async () => {
    const lookup = async (host: string) => host === 'inside.example.com' ? ['10.0.0.5'] : ['93.184.216.34'];
    const calls: string[] = [];
    const fetchMock = (async (url: string) => {
      calls.push(url);
      if (url === 'https://bounce.example.com/') return new Response(null, { status: 302, headers: { location: 'https://inside.example.com/admin' } });
      if (url === 'https://plain.example.com/') return new Response(null, { status: 301, headers: { location: 'http://plain.example.com/' } });
      if (url === 'https://loop.example.com/') return new Response(null, { status: 302, headers: { location: '/' } });
      if (url === 'https://hop.example.com/') return new Response(null, { status: 302, headers: { location: 'https://ok.example.com/jobs' } });
      return new Response('jobs page');
    }) as unknown as typeof fetch;
    const get = createSafeGet({ lookup, fetch: fetchMock });
    await expect(get('https://inside.example.com/')).rejects.toThrow('points to a private network address');
    await expect(get('https://bounce.example.com/')).rejects.toThrow('points to a private network address');
    await expect(get('https://plain.example.com/')).rejects.toThrow('Only https links can be added.');
    await expect(get('https://loop.example.com/')).rejects.toThrow('redirected too many times');
    expect(await get('https://hop.example.com/')).toBe('jobs page');
    expect(calls).not.toContain('https://inside.example.com/admin');
  });
});

describe('the Add a source endpoints', () => {
  afterEach(() => vi.restoreAllMocks());
  const ashbyApi = 'https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true';
  const req = (path: string, body?: unknown, ip = '1.2.3.4') => new Request(`https://atlas.test${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: typeof body === 'string' ? body : JSON.stringify(body) });

  it('compares passcodes safely', () => {
    expect(passcodeMatches('open sesame', 'open sesame')).toBe(true);
    expect(passcodeMatches('open', 'open sesame')).toBe(false);
    expect(passcodeMatches('', '')).toBe(false);
    expect(passcodeMatches(undefined, 'x')).toBe(false);
  });

  it('stays off until a passcode is set', async () => {
    const handle = createSourceSubmitHandler({ env: {} });
    expect(await (await handle(req('/api/sources/submit'))).json()).toEqual({ enabled: false, canAdd: false, needsPasscode: true, needsSignIn: false });
    expect((await handle(req('/api/sources/check', { url: 'https://jobs.ashbyhq.com/acme', passcode: 'x' }))).status).toBe(503);
  });

  it('checks a link with the right passcode and locks out guessing', async () => {
    const { get } = web({ [ashbyApi]: JSON.stringify(ashbyBoard) });
    const handle = createSourceSubmitHandler({ env: { SOURCE_SUBMIT_PASSCODE: 'pass' }, get });
    expect(await (await handle(req('/api/sources/submit'))).json()).toEqual({ enabled: true, canAdd: false, needsPasscode: true, needsSignIn: false });
    const ok = await handle(req('/api/sources/check', { url: 'https://jobs.ashbyhq.com/acme', passcode: 'pass' }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, contractRoles: 1, source: { provider: 'Board', ats: 'ashby' } });
    expect((await handle(req('/api/sources/check', { url: 'http://x.com', passcode: 'pass' }))).status).toBe(400);
    expect((await handle(req('/api/sources/check', 'not json'))).status).toBe(400);
    for (let i = 0; i < 8; i++) expect((await handle(req('/api/sources/check', { url: 'https://jobs.ashbyhq.com/acme', passcode: 'nope' }, '9.9.9.9'))).status).toBe(401);
    expect((await handle(req('/api/sources/check', { url: 'https://jobs.ashbyhq.com/acme', passcode: 'pass' }, '9.9.9.9'))).status).toBe(429);
    expect((await handle(req('/api/sources/check', { url: 'https://jobs.ashbyhq.com/acme', passcode: 'pass' }, '5.5.5.5'))).status).toBe(200);
  });

  it('counts IPv6 clients by their /64 and holds the limit under a burst', async () => {
    expect(clientKey('2001:db8:1:2:aaaa::1, 10.0.0.1')).toBe('2001:db8:1:2::/64');
    expect(clientKey('2001:0db8:0001:0002:ffff:1:2:3')).toBe('2001:db8:1:2::/64');
    expect(clientKey('2001:db8::7')).toBe('2001:db8:0:0::/64');
    expect(clientKey('8.8.8.8')).toBe('8.8.8.8');
    const handle = createSourceSubmitHandler({ env: { SOURCE_SUBMIT_PASSCODE: 'pass' }, get: web({}).get });
    const statuses = await Promise.all(Array.from({ length: 20 }, () => handle(req('/api/sources/check', { url: 'https://jobs.ashbyhq.com/acme', passcode: 'nope' }, '7.7.7.7')).then(r => r.status)));
    expect(statuses.filter(s => s === 401)).toHaveLength(8);
    expect(statuses.filter(s => s === 429)).toHaveLength(12);
  });

  it('gives up on a slow check instead of hitting the function limit', async () => {
    const handle = createSourceSubmitHandler({ env: { SOURCE_SUBMIT_PASSCODE: 'pass' }, get: () => new Promise(() => {}), deadlineMs: 20 });
    const r = await handle(req('/api/sources/check', { url: 'https://jobs.ashbyhq.com/slow', passcode: 'pass' }));
    expect(r.status).toBe(504);
  });

  it('starts the Add source workflow with the link', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const handle = createSourceSubmitHandler({ env: { SOURCE_SUBMIT_PASSCODE: 'pass', GITHUB_DISPATCH_TOKEN: 'tok' }, fetch: fetchMock as unknown as typeof fetch });
    const r = await handle(req('/api/sources/add', { url: 'https://jobs.ashbyhq.com/acme', company: 'Acme', passcode: 'pass' }));
    expect(r.status).toBe(202);
    const added = await r.json() as any;
    expect(added).toMatchObject({ ok: true });
    expect(added.id).toMatch(/^[a-f0-9]{24}$/);
    expect(JSON.stringify(added)).not.toMatch(/github/i);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/rohitdurbha/contract-atlas/actions/workflows/add-source.yml/dispatches');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(String(init.body))).toEqual({ ref: 'main', inputs: { url: 'https://jobs.ashbyhq.com/acme', company: 'Acme', country: 'US', request_id: added.id } });
    const refused = createSourceSubmitHandler({ env: { SOURCE_SUBMIT_PASSCODE: 'pass', GITHUB_DISPATCH_TOKEN: 'tok' }, fetch: (async () => new Response('Bad credentials', { status: 401 })) as unknown as typeof fetch });
    const bad = await refused(req('/api/sources/add', { url: 'https://jobs.ashbyhq.com/acme', passcode: 'pass' }));
    expect(bad.status).toBe(502);
    expect((await bad.json() as any).error).toBe('The check could not be started right now. Try again in a few minutes.');
    const noToken = createSourceSubmitHandler({ env: { SOURCE_SUBMIT_PASSCODE: 'pass' } });
    expect((await noToken(req('/api/sources/add', { url: 'https://jobs.ashbyhq.com/acme', passcode: 'pass' }))).status).toBe(503);
  });

  it('lets a signed-in person check and add without a passcode, a few times a day', async () => {
    const { get } = web({ [ashbyApi]: JSON.stringify(ashbyBoard) });
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const handle = createSourceSubmitHandler({ env: { GITHUB_DISPATCH_TOKEN: 'tok' }, get, fetch: fetchMock as unknown as typeof fetch });
    const signedOut = { accounts: true, user: null };
    expect(await (await handle(req('/api/sources/submit'), signedOut)).json()).toEqual({ enabled: true, canAdd: true, needsPasscode: false, needsSignIn: true });
    expect((await handle(req('/api/sources/check', { url: 'https://jobs.ashbyhq.com/acme' }), signedOut)).status).toBe(401);
    let adds = 0;
    const signedIn = { accounts: true, user: 'u1', allow: async (what: string) => what !== 'source-add' || ++adds <= 1 };
    expect((await handle(req('/api/sources/check', { url: 'https://jobs.ashbyhq.com/acme' }), signedIn)).status).toBe(200);
    expect((await handle(req('/api/sources/add', { url: 'https://jobs.ashbyhq.com/acme' }), signedIn)).status).toBe(202);
    expect((await handle(req('/api/sources/add', { url: 'https://jobs.ashbyhq.com/acme' }), signedIn)).status).toBe(429);
  });

  it('reports the outcome of a run in plain words, found by its request id', async () => {
    const id = 'a1b2c3d4e5f6a1b2c3d4e5f6';
    const responses: Record<string, unknown> = {
      'actions/workflows/add-source.yml/runs?event=workflow_dispatch&per_page=100': { workflow_runs: [{ id: 7, display_title: `Add source ${id}`, status: 'completed', conclusion: 'failure' }] },
      'actions/runs/7/jobs': { jobs: [{ id: 99, steps: [{ name: 'Check the link', conclusion: 'failure' }] }] },
      'check-runs/99/annotations': [{ annotation_level: 'failure', title: 'Not added', message: 'This page asks visitors to sign in before it shows roles.' }],
    };
    const fetchMock = (async (u: string) => new Response(JSON.stringify(responses[u.replace('https://api.github.com/repos/rohitdurbha/contract-atlas/', '')] ?? {}), { status: 200 })) as unknown as typeof fetch;
    const handle = createSourceSubmitHandler({ env: { GITHUB_DISPATCH_TOKEN: 'tok' }, fetch: fetchMock });
    const status = await (await handle(req(`/api/sources/status?id=${id}`), { accounts: true, user: 'u1' })).json();
    expect(status).toEqual({ state: 'failed', message: 'This page asks visitors to sign in before it shows roles.' });
    const waiting = await (await handle(req('/api/sources/status?id=ffffffffffffffffffffffff'), { accounts: true, user: 'u1' })).json();
    expect(waiting.state).toBe('waiting');
    expect((await handle(req('/api/sources/status?id=../etc'), { accounts: true, user: 'u1' })).status).toBe(404);
    // Without the Checks permission the reason comes from the job log.
    const logOnly = (async (u: string) => {
      const path = u.replace('https://api.github.com/repos/rohitdurbha/contract-atlas/', '');
      if (path.startsWith('check-runs/')) return new Response('{}', { status: 403 });
      if (path === 'actions/jobs/99/logs') return new Response('2026-12-28T10:00:00Z ##[error]The board has no open roles right now.\n2026-12-28T10:00:01Z ##[error]Process completed with exit code 2.', { status: 200 });
      return new Response(JSON.stringify(responses[path] ?? {}), { status: 200 });
    }) as unknown as typeof fetch;
    const viaLog = createSourceSubmitHandler({ env: { GITHUB_DISPATCH_TOKEN: 'tok' }, fetch: logOnly });
    expect(await (await viaLog(req(`/api/sources/status?id=${id}`), { accounts: true, user: 'u1' })).json()).toEqual({ state: 'failed', message: 'The board has no open roles right now.' });
  });
});

describe('the Add a source form helpers', () => {
  it('builds the request body and the report lines', () => {
    expect(JSON.parse(submitBody({ url: ' https://jobs.ashbyhq.com/acme ', company: '', country: ' UK ', passcode: 'p' }))).toEqual({ url: 'https://jobs.ashbyhq.com/acme', passcode: 'p', country: 'UK' });
    const report = { ok: true, url: '', message: '', source: { id: 'acme', company: 'Acme', provider: 'Board', ats: 'ashby', board: 'acme' }, api: null, totalRoles: 3, contractRoles: 1, describedRoles: 2, checks: [], samples: [] };
    expect(reportCounts(report)).toBe('3 open roles read, 1 contract role for the feed, 2 with a full description');
    expect(sourceLabel(report)).toBe('Ashby board “acme”');
    expect(sourceLabel({ ...report, source: { ...report.source, provider: 'Web' } })).toBe('Structured job data on the page');
  });
});
