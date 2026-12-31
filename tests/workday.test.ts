import { describe, expect, it } from 'vitest';
import { boardsInHtml, readBoard, type PostInit } from '../server/startups/boards';
import { probeSource } from '../server/source-probe';
import { addedSourceConfig, SOURCES } from '../server/sources';
import { companyName, listWorkday, parseWorkdayUrl, postedAtFromDays, postedDays, readWorkdayAll, readWorkdayBoard, workdayBoardsIn, workdayFromSlug, workdaySlug, type KnownRole } from '../server/workday';

const now = '2026-12-31T20:00:00.000Z';
const HOST = 'acme.wd5.myworkdayjobs.com';
const SLUG = `${HOST}/acme/careers`;

interface FakeRole { title: string; days: string; place?: string; req: string; type?: string; partTime?: boolean; country?: string; extra?: string[]; remote?: string; start?: string }
// A small Workday site. Roles come newest first, twenty to a page, and the
// worker type and time type filters work the way Workday's do.
function fakeSite(roles: FakeRole[], options: { robots?: string; facets?: boolean; status?: (url: string) => number | undefined } = {}) {
  const calls: { url: string; body?: any }[] = [];
  const path = (r: FakeRole) => `/job/${(r.place ?? 'Austin, TX').replace(/\W+/g, '-')}/${r.title.replace(/\W+/g, '-')}_${r.req}`;
  const types = [...new Set(roles.map(r => r.type).filter(Boolean))] as string[];
  const get = async (url: string, init?: PostInit): Promise<string> => {
    calls.push({ url, body: init ? JSON.parse(init.body) : undefined });
    const status = options.status?.(url);
    if (status) throw new Error(`HTTP ${status}`);
    const u = new URL(url);
    if (u.pathname === '/robots.txt') return options.robots ?? 'User-agent: *\nDisallow: /refreshFacet/\n';
    if (u.pathname === '/wday/cxs/acme/careers/jobs') {
      expect(init?.method).toBe('POST');
      const body = JSON.parse(init!.body);
      const wantType = body.appliedFacets.workerSubType?.[0];
      const wantPart = body.appliedFacets.timeType?.[0];
      const list = roles.filter(r => (!wantType || `t-${r.type}` === wantType) && (!wantPart || r.partTime));
      const page = list.slice(body.offset, body.offset + body.limit);
      const facets = options.facets === false ? [] : [
        { facetParameter: 'workerSubType', values: [{ descriptor: 'Regular', id: 't-regular', count: 9 }, ...types.map(t => ({ descriptor: t, id: `t-${t}`, count: roles.filter(r => r.type === t).length }))] },
        { facetParameter: 'timeType', values: [{ descriptor: 'Full time', id: 'ft', count: 9 }, { descriptor: 'Part time', id: 'pt', count: roles.filter(r => r.partTime).length }] },
        { facetParameter: 'locations', values: [{ descriptor: 'Contract City', id: 'loc', count: 3 }] },
      ];
      return JSON.stringify({ total: body.offset === 0 ? list.length : 0, facets: body.offset === 0 ? facets : [], jobPostings: page.map(r => ({ title: r.title, externalPath: path(r), locationsText: r.extra ? `${r.extra.length + 1} Locations` : r.place ?? 'Austin, TX', postedOn: r.days, bulletFields: [r.req.replace(/-\d+$/, '')] })) });
    }
    const role = roles.find(r => u.pathname === `/wday/cxs/acme/careers${path(r)}`);
    if (role) return JSON.stringify({
      jobPostingInfo: { title: role.title, location: role.place ?? 'Austin, TX', additionalLocations: role.extra ?? [], startDate: role.start ?? '2026-12-30', timeType: role.partTime ? 'Part time' : 'Full time', remoteType: role.remote ?? 'Onsite', jobReqId: role.req, jobDescription: `<p>About the ${role.title} role.</p><ul><li>Build things</li></ul>`, jobRequisitionLocation: { country: { descriptor: role.country ?? 'United States of America' } }, externalUrl: `https://${HOST}/Careers${path(role)}` },
      hiringOrganization: { name: '100 Acme Corp, Inc.' },
    });
    throw new Error('HTTP 404');
  };
  return { get, calls };
}

describe('Workday links', () => {
  it('reads the site from the links people paste', () => {
    expect(parseWorkdayUrl('https://agiliti.wd5.myworkdayjobs.com/careers')).toEqual({ host: 'agiliti.wd5.myworkdayjobs.com', tenant: 'agiliti', site: 'careers' });
    expect(parseWorkdayUrl('https://agiliti.wd5.myworkdayjobs.com/en-US/Careers/job/Minneapolis---Corporate/Associate-Software-Engineer_JR45226-1')?.site).toBe('careers');
    expect(parseWorkdayUrl('nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite/jobs')).toEqual({ host: 'nvidia.wd5.myworkdayjobs.com', tenant: 'nvidia', site: 'nvidiaexternalcareersite' });
    expect(parseWorkdayUrl('https://wd1.myworkdaysite.com/en-US/recruiting/globex/External')).toEqual({ host: 'wd1.myworkdaysite.com', tenant: 'globex', site: 'external' });
    expect(parseWorkdayUrl('https://agiliti.wd5.myworkdayjobs.com/')).toBeNull();
    expect(parseWorkdayUrl('https://agiliti.wd5.myworkdayjobs.com/wday/authgwy/login')).toBeNull();
    expect(parseWorkdayUrl('https://jobs.lever.co/acme')).toBeNull();
    expect(parseWorkdayUrl('https://myworkdayjobs.com.evil.example/careers')).toBeNull();
  });

  it('names a board the same way from its slug', () => {
    const b = parseWorkdayUrl('https://wd1.myworkdaysite.com/recruiting/globex/External')!;
    expect(workdaySlug(b)).toBe('wd1.myworkdaysite.com/globex/external');
    expect(workdayFromSlug(workdaySlug(b))).toEqual(b);
    expect(workdayFromSlug('acme')).toBeNull();
  });

  it('finds Workday boards linked from a careers page', () => {
    const html = '<a href="https://acme.wd5.myworkdayjobs.com/en-US/Careers">Jobs</a> <a href="https://acme.wd5.myworkdayjobs.com/Careers/job/X/Y_R1">Role</a>';
    expect(workdayBoardsIn(html).map(workdaySlug)).toEqual([SLUG]);
    expect(boardsInHtml(html)).toEqual([{ ats: 'workday', board: SLUG }]);
    expect(boardsInHtml('https://agiliti.wd5.myworkdayjobs.com/careers')).toEqual([{ ats: 'workday', board: 'agiliti.wd5.myworkdayjobs.com/agiliti/careers' }]);
  });

  it('turns posted days into dates', () => {
    expect(postedDays('Posted Today')).toBe(0);
    expect(postedDays('Posted Yesterday')).toBe(1);
    expect(postedDays('Posted 8 Days Ago')).toBe(8);
    expect(postedDays('Posted 30+ Days Ago')).toBe(31);
    expect(postedDays('')).toBeNull();
    expect(postedAtFromDays(0, now)).toBe(now);
    expect(postedAtFromDays(2, now)).toBe('2026-12-29T12:00:00.000Z');
    // Noon later today would be in the future, so it is the moment instead.
    expect(postedAtFromDays(0, '2026-12-31T08:00:00.000Z')).toBe('2026-12-31T08:00:00.000Z');
  });

  it('cleans the hiring entity into a company name', () => {
    expect(companyName('Agiliti Health, Inc.')).toBe('Agiliti Health');
    expect(companyName('100 Salesforce')).toBe('Salesforce');
    expect(companyName('NVIDIA USA')).toBe('NVIDIA');
  });

  it('accepts a Workday board as an added contract source', () => {
    const entry = addedSourceConfig({ id: 'acme-workday', company: 'Acme', provider: 'Board', url: `https://${HOST}/careers`, country: 'US', ats: 'workday', board: SLUG, addedAt: now }, new Set());
    expect(entry).toMatchObject({ provider: 'Board', ats: 'workday', board: SLUG });
  });
});

describe('reading a Workday site', () => {
  const page = (n: number, days: string) => Array.from({ length: n }, (_, i) => ({ title: `Data Analyst ${i}`, days, req: `R${days.length}${i}` }));

  it('pages newest first and stops once roles are older than it needs', async () => {
    const roles: FakeRole[] = [...page(20, 'Posted Today'), ...page(20, 'Posted 9 Days Ago'), ...page(20, 'Posted 30+ Days Ago')];
    const site = fakeSite(roles, { facets: false });
    const list = await listWorkday(workdayFromSlug(SLUG)!, site.get, { maxDays: 7, pauseMs: 0 });
    expect(list.total).toBe(60);
    expect(list.postings).toHaveLength(40);
    expect(site.calls[0].url).toBe(`https://${HOST}/robots.txt`);
    expect(site.calls.filter(c => c.body).map(c => c.body.offset)).toEqual([0, 20]);
  });

  it('marks contract and part-time roles through Workday filters, but not interns', async () => {
    const roles: FakeRole[] = [
      { title: 'Data Engineer', days: 'Posted Today', req: 'R1', type: 'Contractor' },
      { title: 'Software Engineer', days: 'Posted Today', req: 'R2' },
      { title: 'Data Analyst', days: 'Posted Yesterday', req: 'R3', partTime: true },
      { title: 'Data Science Intern', days: 'Posted Yesterday', req: 'R4', type: 'Temporary' },
      { title: 'Cloud Engineer', days: 'Posted 30+ Days Ago', req: 'R5', type: 'Contractor' },
    ];
    const list = await listWorkday(workdayFromSlug(SLUG)!, fakeSite(roles).get, { maxDays: 7, pauseMs: 0 });
    const by = new Map(list.postings.map(p => [p.title, p]));
    expect(by.get('Data Engineer')?.contractType).toBe('Contractor');
    expect(by.get('Cloud Engineer')?.contractType).toBe('Contractor');
    expect(by.get('Software Engineer')?.contractType).toBeNull();
    expect(by.get('Data Analyst')?.partTime).toBe(true);
    expect(by.get('Data Science Intern')?.contractType).toBeNull();
  });

  it('respects robots.txt', async () => {
    const site = fakeSite(page(3, 'Posted Today'), { robots: 'User-agent: *\nDisallow: /wday/\n' });
    await expect(listWorkday(workdayFromSlug(SLUG)!, site.get, { maxDays: 7, pauseMs: 0 })).rejects.toThrow(/robots\.txt disallows/);
    expect(site.calls).toHaveLength(1);
  });

  it('tries again when the site asks it to slow down', async () => {
    let busy = 1;
    const site = fakeSite(page(3, 'Posted Today'), { facets: false, status: url => url.endsWith('/jobs') && busy-- > 0 ? 429 : undefined });
    const list = await listWorkday(workdayFromSlug(SLUG)!, site.get, { maxDays: 7, pauseMs: 0 });
    expect(list.postings).toHaveLength(3);
  });

  it('reads a board for the form with descriptions for its contract roles', async () => {
    const roles: FakeRole[] = [
      { title: 'Data Engineer (Contract)', days: 'Posted Today', req: 'R1' },
      { title: 'Backend Engineer', days: 'Posted Today', req: 'R2', type: 'Contractor', extra: ['Remote, US'] },
      { title: 'Product Designer', days: 'Posted Yesterday', req: 'R3' },
    ];
    const read = await readWorkdayBoard(SLUG, fakeSite(roles).get, now, 0);
    expect(read.total).toBe(3);
    expect(read.boardName).toBe('Acme');
    const backend = read.roles.find(r => r.title === 'Backend Engineer')!;
    expect(backend).toMatchObject({ id: `workday:${SLUG}:Backend-Engineer_R2`, employmentType: 'Contractor', location: 'Austin, TX / Remote, US', postedAt: now });
    expect(backend.url).toBe(`https://${HOST}/Careers/job/Austin-TX/Backend-Engineer_R2`);
    expect(backend.description).toContain('About the Backend Engineer role');
    expect(read.roles.find(r => r.title === 'Product Designer')?.employmentType).toBe('Full time');
    // The shared reader sends Workday boards here too.
    expect((await readBoard({ ats: 'workday', board: SLUG }, fakeSite(roles).get)).roles).toHaveLength(3);
  });
});

describe('Workday roles for both feeds', () => {
  const board = { ats: 'workday' as const, slug: SLUG, company: 'Acme' };
  const roles: FakeRole[] = [
    { title: 'Software Engineer', days: 'Posted Today', req: 'R1', place: 'Austin, TX' },
    { title: 'Software Engineer', days: 'Posted Today', req: 'R1-2', place: 'Denver, CO' },
    { title: 'Data Analyst', days: 'Posted Yesterday', req: 'R2', place: 'Bangalore, India' },
    { title: 'Product Manager', days: 'Posted 2 Days Ago', req: 'R3', extra: ['Toronto, Canada'] },
    { title: 'Senior Data Engineer', days: 'Posted Today', req: 'R4' },
    { title: 'Data Engineer', days: 'Posted 3 Days Ago', req: 'R5', place: 'Corporate HQ', country: 'Germany' },
    { title: 'Customer Success Associate', days: 'Posted Today', req: 'R6', partTime: true },
    { title: 'Cloud Engineer', days: 'Posted 30+ Days Ago', req: 'R7', type: 'Contractor', start: '2026-11-20' },
    { title: 'Machine Learning Engineer', days: 'Posted 9 Days Ago', req: 'R8' },
  ];

  it('keeps entry and mid-level US roles and opens postings only where it must', async () => {
    const site = fakeSite(roles);
    const both = (await readWorkdayAll(board, site.get, now, new Map(), { pauseMs: 0 }))!;
    expect(both.fullTime.map(r => `${r.title} | ${r.location}`).sort()).toEqual(['Product Manager | Austin, TX / Toronto, Canada', 'Software Engineer | Austin, TX', 'Software Engineer | Denver, CO']);
    const swe = both.fullTime.find(r => r.location === 'Austin, TX')!;
    expect(swe).toMatchObject({ ats: 'workday', board: SLUG, company: 'Acme', family: 'Software', postedAt: now, job: 'wdr1', url: `https://${HOST}/careers/job/Austin-TX/Software-Engineer_R1` });
    // Two postings of one requisition share a job key, so they fold into one card.
    expect(both.fullTime.find(r => r.location === 'Denver, CO')?.job).toBe('wdr1');
    expect(both.contracts).toHaveLength(1);
    expect(both.contracts[0]).toMatchObject({ title: 'Cloud Engineer', employmentType: 'Contractor', postedAt: '2026-11-20T12:00:00.000Z', company: 'Acme' });
    expect(both.contracts[0].description).toContain('About the Cloud Engineer role');
    // Austin and Denver name the US and Bangalore names India, so only the
    // multi-place role, the unplaceable one and the contract role are opened.
    const opened = site.calls.filter(c => c.url.includes('/job/')).map(c => c.url.split('/').pop());
    expect(opened.sort()).toEqual(['Cloud-Engineer_R7', 'Data-Engineer_R5', 'Product-Manager_R3']);
  });

  it('does not open a posting the last run already had, and keeps its date', async () => {
    const site = fakeSite(roles);
    const known = new Map<string, KnownRole>([
      [`workday:${SLUG}:Product-Manager_R3`, { postedAt: '2026-12-29T03:00:00.000Z', location: 'Austin, TX / Toronto, Canada', remote: false, url: 'https://example.invalid/pm' }],
      [`workday:${SLUG}:Cloud-Engineer_R7`, { postedAt: '2026-11-20T12:00:00.000Z', location: 'Austin, TX', remote: false, url: 'https://example.invalid/cloud', country: 'United States', description: 'Kept text.', employmentType: 'Contractor' }],
    ]);
    const both = (await readWorkdayAll(board, site.get, now, known, { pauseMs: 0 }))!;
    expect(both.fullTime.find(r => r.title === 'Product Manager')).toMatchObject({ postedAt: '2026-12-29T03:00:00.000Z', url: 'https://example.invalid/pm' });
    expect(both.contracts[0].description).toBe('Kept text.');
    expect(site.calls.filter(c => c.url.includes('/job/')).map(c => c.url.split('/').pop())).toEqual(['Data-Engineer_R5']);
  });

  it('opens at most a set number of postings a run', async () => {
    const site = fakeSite(roles);
    await readWorkdayAll(board, site.get, now, new Map(), { pauseMs: 0, maxDetails: 1 });
    expect(site.calls.filter(c => c.url.includes('/job/'))).toHaveLength(1);
  });

  it('reports a site that is gone', async () => {
    const site = fakeSite(roles, { status: url => url.endsWith('/jobs') ? 404 : undefined });
    expect(await readWorkdayAll(board, site.get, now, new Map(), { pauseMs: 0 })).toBeNull();
  });
});

describe('adding a Workday site through the form', () => {
  it('reads the site from the link without loading its page', async () => {
    const site = fakeSite([
      { title: 'Data Engineer', days: 'Posted Today', req: 'R1', type: 'Contractor' },
      { title: 'Software Engineer', days: 'Posted Today', req: 'R2' },
    ]);
    const r = await probeSource({ url: `https://${HOST}/en-US/Careers` }, { get: site.get, now, existing: SOURCES, boardsInUse: [] });
    expect(r.ok).toBe(true);
    expect(r.source).toMatchObject({ provider: 'Board', ats: 'workday', board: SLUG, company: 'Acme' });
    expect(r.message).toContain('Its Workday board lists 2 open roles, and 1 is contract work');
    expect(site.calls.some(c => c.url === `https://${HOST}/en-US/Careers`)).toBe(false);
  });

  it('says plainly when Workday turns the check away, and stops there', async () => {
    const site = fakeSite([{ title: 'Data Engineer', days: 'Posted Today', req: 'R1' }], { status: url => url.endsWith('/jobs') ? 429 : undefined });
    const r = await probeSource({ url: `https://${HOST}/careers` }, { get: site.get, now, existing: SOURCES, boardsInUse: [] });
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Workday turned the check away (HTTP 429), which usually means its bot protection blocks the servers Nautilus runs on. Nautilus does not try to get around that, so this board cannot be added right now.');
    expect(r.checks.find(c => c.name === 'Not turned away by the site')?.ok).toBe(false);
    // One request and two slower tries, never more.
    expect(site.calls.filter(c => c.url.endsWith('/jobs'))).toHaveLength(3);
  }, 15_000);

  it('says when the Full-time collector already reads the site', async () => {
    const r = await probeSource({ url: `https://${HOST}/careers` }, { get: fakeSite([]).get, now, existing: SOURCES, boardsInUse: [{ ats: 'workday', slug: SLUG, company: 'Acme', roles: 3 }] });
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Acme is already covered, because Nautilus reads its Workday board every hour. 3 of its roles are on the Full-time page right now.');
  });
});
