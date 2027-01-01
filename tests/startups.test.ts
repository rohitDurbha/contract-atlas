import { describe, it, expect, vi } from 'vitest';
import { openSQLite } from '../server/sqlite';
import { ATS_LIST, boardsInHtml, boardUrl, comeetApiUrl, comeetConfig, comeetMentions, hasComeetLinks, readBoard, readComeetApi, readComeetHtml, readAshby, readGreenhouse, readLever, readManatal, readRecruitee, readRippling, readSiteHtml, readTeamtailor, readWorkable, readYcHtml, ycPay } from '../server/startups/boards';
import { boardMatches, collectStartups, guessSlugs, resolveCompany, startupCompanies, startupJobs, startupOverview, STARTUP_COMPANIES, type StartupCompany } from '../server/startups/collect';
import { freeFetch } from '../server/free-runtime';

const ashby = {
  jobs: [
    { id: 'a1', title: 'Founding Engineer', team: 'Engineering', location: 'San Francisco', secondaryLocations: [{ location: 'Remote (US)' }], isRemote: false, workplaceType: 'Hybrid', employmentType: 'FullTime', publishedAt: '2026-11-20T10:00:00Z', jobUrl: 'https://jobs.ashbyhq.com/acme/a1', descriptionPlain: 'Acme builds rockets. Join Acme to build Acme engines.', compensation: { summaryComponents: [{ compensationType: 'Salary', interval: '1 YEAR', currencyCode: 'USD', minValue: 180000, maxValue: 220000 }] } },
    { id: 'a2', title: 'Hidden', isListed: false, location: 'NYC' },
  ],
};

describe('board readers', () => {
  it('reads Ashby roles with pay, teams and remote locations', () => {
    const { roles } = readAshby(ashby, 'acme');
    expect(roles).toHaveLength(1);
    expect(roles[0]).toMatchObject({ id: 'ashby:acme:a1', title: 'Founding Engineer', team: 'Engineering', location: 'San Francisco · Remote (US)', remote: true, employmentType: 'Full Time', payMin: 180000, payMax: 220000, currency: 'USD', payInterval: 'year', url: 'https://jobs.ashbyhq.com/acme/a1' });
  });

  it('reads Greenhouse, Lever, Workable and Teamtailor boards', () => {
    const gh = readGreenhouse({ jobs: [{ id: 7, title: 'ML Engineer', location: { name: 'Remote - US' }, departments: [{ name: 'Research' }], absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/7', first_published: '2026-11-01T00:00:00Z', content: '&lt;p&gt;Hello&lt;/p&gt;' }] }, 'acme', 'Acme');
    expect(gh.roles[0]).toMatchObject({ id: 'greenhouse:acme:7', team: 'Research', remote: true, postedAt: '2026-11-01T00:00:00.000Z' });
    const lever = readLever([{ id: 'x', text: 'Designer', categories: { team: 'Design', location: 'London', commitment: 'Full-time' }, createdAt: 1763000000000, hostedUrl: 'https://jobs.lever.co/acme/x', descriptionPlain: 'Design at Acme', salaryRange: { min: 60000, max: 80000, currency: 'GBP', interval: 'per-year-salary' } }], 'acme');
    expect(lever.roles[0]).toMatchObject({ title: 'Designer', employmentType: 'Full-time', currency: 'GBP', payInterval: 'year', remote: false });
    const wk = readWorkable({ name: 'Open', jobs: [{ title: 'Support Lead', shortcode: 'AB12', telecommuting: true, country: 'Germany', url: 'https://apply.workable.com/j/AB12' }] }, 'open-252');
    expect(wk).toMatchObject({ boardName: 'Open', roles: [{ id: 'workable:open-252:AB12', remote: true, location: 'Germany' }] });
    const tt = readTeamtailor('<rss><channel><item><title>AE</title><link>https://compriai.teamtailor.com/jobs/123-ae</link><pubDate>Mon, 16 Nov 2026 10:00:00 +0100</pubDate><description>&lt;p&gt;Sell&lt;/p&gt;</description></item></channel></rss>', 'compriai');
    expect(tt.roles[0]).toMatchObject({ id: 'teamtailor:compriai:123-ae', title: 'AE', summary: 'Sell' });
  });

  it('reads Rippling boards and merges a role listed once per location', () => {
    const rows = [
      { uuid: 'u1', name: 'Power Engineering Lead', department: { label: 'Engineering' }, url: 'https://ats.rippling.com/gridsight/jobs/u1', workLocation: { label: 'Denver, CO' } },
      { uuid: 'u1', name: 'Power Engineering Lead', department: { label: 'Engineering' }, url: 'https://ats.rippling.com/gridsight/jobs/u1', workLocation: 'Remote (US)' },
      { uuid: 'u2', name: 'Recruiter', department: 'People', workLocation: 'London' },
      { uuid: '', name: 'No id' },
    ];
    const read = readRippling(rows, 'gridsight');
    expect(read.roles).toHaveLength(2);
    expect(read.roles[0]).toMatchObject({ id: 'rippling:gridsight:u1', title: 'Power Engineering Lead', team: 'Engineering', location: 'Denver, CO · Remote (US)', remote: true, url: 'https://ats.rippling.com/gridsight/jobs/u1' });
    expect(read.roles[1]).toMatchObject({ team: 'People', remote: false, url: 'https://ats.rippling.com/gridsight/jobs/u2' });
    expect(readRippling({ items: rows }, 'gridsight').roles).toHaveLength(2);
    expect(boardUrl({ ats: 'rippling', board: 'xcures-inc' })).toBe('https://api.rippling.com/platform/api/ats/v1/board/xcures-inc/jobs');
  });

  it('reads Recruitee offers from a subdomain or the company careers host', () => {
    const offers = { offers: [
      { id: 11, slug: 'solution-engineer', title: 'Solution Engineer', status: 'published', department: 'Sales', city: 'Utrecht', country: 'Netherlands', remote: false, employment_type_code: 'fulltime_permanent', published_at: '2026-11-20 08:23:10 UTC', careers_url: 'https://careers.tekst.com/o/solution-engineer', description: '<p>Tekst helps teams</p>', salary: { min: '50000', max: '70000', currency: 'EUR', period: 'year' } },
      { id: 12, slug: 'bdr', title: 'BDR Nordics', remote: true, locations: [{ city: 'Stockholm', country: 'Sweden' }] },
      { id: 13, title: 'Old', status: 'closed' },
    ] };
    const read = readRecruitee(offers, 'careers.tekst.com');
    expect(read.roles).toHaveLength(2);
    expect(read.roles[0]).toMatchObject({ id: 'recruitee:careers.tekst.com:11', team: 'Sales', location: 'Utrecht, Netherlands', remote: false, employmentType: 'Fulltime permanent', postedAt: '2026-11-20T08:23:10.000Z', payMin: 50000, payMax: 70000, currency: 'EUR', payInterval: 'year', summary: 'Tekst helps teams' });
    expect(read.roles[1]).toMatchObject({ location: 'Stockholm, Sweden', remote: true, url: 'https://careers.tekst.com/o/bdr' });
    expect(boardUrl({ ats: 'recruitee', board: 'tekst' })).toBe('https://tekst.recruitee.com/api/offers/');
    expect(boardUrl({ ats: 'recruitee', board: 'careers.tekst.com' })).toBe('https://careers.tekst.com/api/offers/');
  });

  it('reads a Greenhouse board hosted in the EU when both US routes answer 404', async () => {
    const calls: string[] = [];
    const row = (id: number) => `<a href="https://job-boards.eu.greenhouse.io/acme/jobs/${id}"><p>Role ${id}</p><p>Berlin</p></a>`;
    const hosted = async (url: string) => {
      calls.push(url);
      if (url === 'https://job-boards.eu.greenhouse.io/acme') return `<html><head><title>Jobs at Acme</title></head><body>${row(1)}${row(2)}</body></html>`;
      throw new Error('HTTP 404');
    };
    const page = await readBoard({ ats: 'greenhouse', board: 'acme' }, hosted);
    expect(page.boardName).toBe('Acme');
    expect(page.roles).toHaveLength(2);
    expect(page.roles[0]).toMatchObject({ id: 'greenhouse:acme:1', title: 'Role 1', location: 'Berlin', url: 'https://job-boards.eu.greenhouse.io/acme/jobs/1' });
    expect(calls).toEqual(['https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true', 'https://job-boards.greenhouse.io/acme', 'https://job-boards.eu.greenhouse.io/acme']);

    const gone = async () => { throw new Error('HTTP 404'); };
    await expect(readBoard({ ats: 'greenhouse', board: 'gone' }, gone)).rejects.toThrow('HTTP 404, and the hosted board answered HTTP 404, and the EU hosted board answered HTTP 404');
    const eudown = async (url: string) => {
      if (url.startsWith('https://job-boards.eu.')) throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND job-boards.eu.greenhouse.io'), { code: 'ENOTFOUND', hostname: 'job-boards.eu.greenhouse.io' }) });
      throw new Error('HTTP 404');
    };
    await expect(readBoard({ ats: 'greenhouse', board: 'gone' }, eudown)).rejects.toThrow(/the EU hosted board answered fetch failed \(.*ENOTFOUND job-boards\.eu\.greenhouse\.io\)$/);
  });

  it('reads the hosted Greenhouse page when the boards API answers 404', async () => {
    const row = (id: number, title: string, place: string) => `<tr class="job-post"><td><a href="https://job-boards.greenhouse.io/radiant/jobs/${id}"><p class="body body--medium">${title}<span class="tag-container"><span class="tag-text">New</span></span></p><p class="body body__secondary body--metadata">${place}</p></a></td></tr>`;
    const page = `<html><head><title>Jobs at Radiant</title></head><body><div class="job-posts--table--department"><h3 class="section-header">Engineering</h3><table>${row(4653680005, 'Mechanical Engineer, Electrical Systems', 'El Segundo, CA')}${row(4653680006, 'Reactor Physicist', 'Remote - US')}</table></div><a href="https://job-boards.greenhouse.io/other/jobs/1">x</a></body></html>`;
    const calls: string[] = [];
    const get = async (url: string) => {
      calls.push(url);
      if (url === 'https://job-boards.greenhouse.io/radiant') return page;
      if (url === 'https://job-boards.greenhouse.io/radiant?page=2') return page;
      throw new Error('HTTP 404');
    };
    const read = await readBoard({ ats: 'greenhouse', board: 'radiant' }, get);
    expect(read.boardName).toBe('Radiant');
    expect(read.roles).toHaveLength(2);
    expect(read.roles[0]).toMatchObject({ id: 'greenhouse:radiant:4653680005', title: 'Mechanical Engineer, Electrical Systems', team: 'Engineering', location: 'El Segundo, CA', remote: false, url: 'https://job-boards.greenhouse.io/radiant/jobs/4653680005' });
    expect(read.roles[1]).toMatchObject({ remote: true });
    expect(calls).not.toContain('https://job-boards.greenhouse.io/radiant?page=2');
    await expect(readBoard({ ats: 'greenhouse', board: 'gone' }, get)).rejects.toThrow('HTTP 404, and the hosted board answered HTTP 404');
    const empty = async (url: string) => { if (url.includes('job-boards')) return '<html><body><div id="root"></div></body></html>'; throw new Error('HTTP 404'); };
    await expect(readBoard({ ats: 'greenhouse', board: 'shell' }, empty)).rejects.toThrow('HTTP 404, and the hosted board page (47 characters) listed no roles');
    const down = async () => { throw new Error('HTTP 500'); };
    await expect(readBoard({ ats: 'greenhouse', board: 'radiant' }, down)).rejects.toThrow('HTTP 500');
  });

  it('finds board links on a careers page and skips path words', () => {
    const html = '<a href="https://jobs.ashbyhq.com/Lightfield/abc">x</a><script src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script><a href="https://jobs.lever.co/acme-co">y</a><a href="https://jobs.ashbyhq.com/api/x">z</a>';
    expect(boardsInHtml(html)).toEqual([{ ats: 'ashby', board: 'Lightfield' }, { ats: 'greenhouse', board: 'acme' }, { ats: 'lever', board: 'acme-co' }]);
    const more = '<a href="https://ats.rippling.com/gridsight/jobs/u1">x</a><a href="https://ats.rippling.com/api/v2/x">y</a><a href="https://acme.recruitee.com/o/pm">z</a><img src="https://app.recruitee.com/logo.png">';
    expect(boardsInHtml(more)).toEqual([{ ats: 'rippling', board: 'gridsight' }, { ats: 'recruitee', board: 'acme' }]);
  });

  it('reads Manatal careers pages from either API shape and pages through them', async () => {
    const legacy = { count: 3, next: null, results: [
      { id: 101, hash: 'V635VWX8', position_name: 'Senior Embedded Software Engineer', city: 'Allen', state: 'Texas', country: 'United States', is_remote: false, contract_details: 'full_time', created_at: '2026-11-30T16:00:00Z', description: '<p>Castelion builds flight software.</p>', salary_min: 150000, salary_max: 210000, currency: 'USD', salary_frequency: 'yearly' },
      { id: 102, hash: 'W38X8V8W', position_name: 'HITL Test Infrastructure Engineer', location_display: 'Remote, US', is_remote: true },
      { id: 103, hash: '', position_name: '' },
    ] };
    const read = readManatal(legacy, 'castelion-corporation');
    expect(read.roles).toHaveLength(2);
    expect(read.roles[0]).toMatchObject({ id: 'manatal:castelion-corporation:V635VWX8', location: 'Allen, Texas, United States', remote: false, employmentType: 'Full time', postedAt: '2026-11-30T16:00:00.000Z', payMin: 150000, payMax: 210000, currency: 'USD', payInterval: 'year', summary: 'Castelion builds flight software.', url: 'https://www.careers-page.com/castelion-corporation/job/V635VWX8' });
    expect(read.roles[1]).toMatchObject({ location: 'Remote, US', remote: true });
    const modern = { page: 1, size: 1, pages: 2, total: 2, items: [{ id: 'u-1', status: 'published', is_hide_salary: true, minimum_salary: 90, payment_frequency: 'hour', currency: 'USD', location: { city: 'Torrance', state: 'CA', country: 'US' }, translations: [{ language_code: 'en', name: 'Machinist', description: 'Cut metal' }] }, { id: 'u-2', status: 'unpublished', translations: [{ name: 'Draft' }] }] };
    expect(readManatal(modern, 'acme').roles).toEqual([expect.objectContaining({ id: 'manatal:acme:u-1', title: 'Machinist', location: 'Torrance, CA, US', payMin: null, payInterval: null })]);
    const api = boardUrl({ ats: 'manatal', board: 'acme' });
    expect(api).toBe('https://api.manatal.com/open/v3/career-page/acme/jobs/?page_size=100');
    const pages: Record<string, string> = {
      [api]: JSON.stringify({ results: [legacy.results[0]], next: 'https://api.manatal.com/open/v3/career-page/acme/jobs/?page=2&page_size=100' }),
      'https://api.manatal.com/open/v3/career-page/acme/jobs/?page=2&page_size=100': JSON.stringify({ results: [legacy.results[1]], next: null }),
    };
    const web = fakeWeb(pages);
    expect((await readBoard({ ats: 'manatal', board: 'acme' }, web.get)).roles.map(r => r.title)).toEqual(['Senior Embedded Software Engineer', 'HITL Test Infrastructure Engineer']);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await readBoard({ ats: 'manatal', board: 'acme' }, fakeWeb(pages).get);
      expect(warn).not.toHaveBeenCalled();
      // The live legacy API gives currency_code and pay without a period.
      const live = { hash: 'W3579556', position_name: 'Avionics Hardware Engineer', city: 'Torrance', country: 'United States', currency_code: 'USD', is_salary_visible: true, salary_min: '110000.00', salary_max: '200000.00' };
      const read = await readBoard({ ats: 'manatal', board: 'acme' }, fakeWeb({ [api]: JSON.stringify({ results: [live, { ...live, hash: 'B2', salary_min: 25, salary_max: 32 }] }) }).get);
      expect(read.roles.map(r => [r.currency, r.payMin, r.payInterval])).toEqual([['USD', 110000, 'year'], ['USD', 25, 'hour']]);
      expect(warn).not.toHaveBeenCalled();
      const unclear = fakeWeb({ [api]: JSON.stringify({ results: [{ hash: 'A1', position_name: 'Machinist', salary_min: 3000, salary_max: 4000, salary_period: 'monthly' }] }) });
      await readBoard({ ats: 'manatal', board: 'acme' }, unclear.get);
      expect(warn).toHaveBeenCalledWith('Manatal board acme answered pay without a readable period; job fields: hash, position_name, salary_max, salary_min, salary_period');
    } finally {
      warn.mockRestore();
    }
  });

  it('falls back to the hosted Manatal page and says why when both fail', async () => {
    const html = '<html><head><title>Job Openings at Castelion Corporation</title></head><body><a href="/castelion-corporation/job/V635VWX8"><h5>Senior FPGA Engineer</h5></a><a href="/castelion-corporation/job/V635VWX8/apply">Apply</a><a href="https://www.careers-page.com/castelion-corporation/job/QW76R759">Software Infrastructure Engineer</a><a href="/other/job/AAAA1111">Elsewhere</a></body></html>';
    const web = fakeWeb({ 'https://www.careers-page.com/castelion-corporation': html });
    const read = await readBoard({ ats: 'manatal', board: 'castelion-corporation' }, web.get);
    expect(read.roles.map(r => [r.title, r.url])).toEqual([
      ['Senior FPGA Engineer', 'https://www.careers-page.com/castelion-corporation/job/V635VWX8'],
      ['Software Infrastructure Engineer', 'https://www.careers-page.com/castelion-corporation/job/QW76R759'],
    ]);
    await expect(readBoard({ ats: 'manatal', board: 'gone' }, fakeWeb({}).get)).rejects.toThrow('HTTP 404, and the careers page answered HTTP 404');
    const shell = fakeWeb({ 'https://api.manatal.com/open/v3/career-page/shell/jobs/?page_size=100': '<html></html>', 'https://www.careers-page.com/shell': '<div id="app"></div>' });
    await expect(readBoard({ ats: 'manatal', board: 'shell' }, shell.get)).rejects.toThrow('Board did not answer with JSON., and the careers page (20 characters) listed no roles');
    expect(boardsInHtml('<a href="https://www.careers-page.com/castelion-corporation/job/V635VWX8">x</a>')).toEqual([{ ats: 'manatal', board: 'castelion-corporation' }]);
  });
});

const comeetPage = `<html><head><meta property="og:site_name" content="Pluto Security"></head><body><h2>Open positions</h2>
  <a href="/careers/co/tel-aviv/F8.57D/technical-customer-success-manager/all"><h3>Technical Customer Success Manager</h3><span>Tel Aviv</span><span>Full-time</span><span>Senior</span></a>
  <a href="https://pluto.security/careers/co/us/18.57F/product-marketing-lead/all/"><h3>Product Marketing Lead</h3><span>US · Full-time</span></a>
  <a href="co/remote/0C.372/senior-account-executive/all">Senior Account Executive</a>
  <a href="/careers/co/us/18.57F/product-marketing-lead/all">Apply</a>
  <a href="/book-a-demo/">Book a demo</a></body></html>`;

describe('Comeet careers sites', () => {
  it('reads positions linked on a Comeet careers site on the company domain', () => {
    expect(hasComeetLinks(comeetPage)).toBe(true);
    expect(hasComeetLinks('<a href="/co/us/careers">x</a><a href="https://jobs.lever.co/x">y</a>')).toBe(false);
    const read = readComeetHtml(comeetPage, 'pluto.security/careers/');
    expect(read.boardName).toBe('Pluto Security');
    expect(read.roles).toEqual([
      expect.objectContaining({ id: 'comeet:pluto.security/careers/:F8.57D', title: 'Technical Customer Success Manager', location: 'Tel Aviv', remote: false, employmentType: 'Full-time', url: 'https://pluto.security/careers/co/tel-aviv/F8.57D/technical-customer-success-manager/all' }),
      expect.objectContaining({ id: 'comeet:pluto.security/careers/:18.57F', title: 'Product Marketing Lead', location: 'US', url: 'https://pluto.security/careers/co/us/18.57F/product-marketing-lead/all/' }),
      expect.objectContaining({ id: 'comeet:pluto.security/careers/:0C.372', title: 'Senior Account Executive', location: 'Remote', remote: true, employmentType: null, url: 'https://pluto.security/careers/co/remote/0C.372/senior-account-executive/all' }),
    ]);
  });

  it('reads a Comeet hosted page found through a link and respects robots.txt', async () => {
    const hosted = '<a href="https://www.comeet.com/jobs/acme/A1.B2C/backend-engineer/D4.E5F">Backend Engineer</a>';
    expect(boardsInHtml('<a href="https://www.comeet.com/jobs/acme/a1.b2c">Jobs</a>')).toEqual([{ ats: 'comeet', board: 'www.comeet.com/jobs/acme/A1.B2C' }]);
    expect(boardUrl({ ats: 'comeet', board: 'www.comeet.com/jobs/acme/A1.B2C' })).toBe('https://www.comeet.com/jobs/acme/A1.B2C');
    const web = fakeWeb({ 'https://www.comeet.com/jobs/acme/A1.B2C': hosted });
    const read = await readBoard({ ats: 'comeet', board: 'www.comeet.com/jobs/acme/A1.B2C' }, web.get);
    expect(read.roles).toEqual([expect.objectContaining({ id: 'comeet:www.comeet.com/jobs/acme/A1.B2C:D4.E5F', title: 'Backend Engineer', location: 'Not listed' })]);
    const blocked = fakeWeb({ 'https://shy.example/robots.txt': 'User-agent: *\nDisallow: /careers', 'https://shy.example/careers/': comeetPage });
    await expect(readBoard({ ats: 'comeet', board: 'shy.example/careers/' }, blocked.get)).rejects.toThrow('disallows automated reading');
    expect(blocked.calls).not.toContain('https://shy.example/careers/');
    await expect(readBoard({ ats: 'comeet', board: 'empty.example/careers/' }, fakeWeb({ 'https://empty.example/careers/': '<p>No openings</p>' }).get)).rejects.toThrow('The careers page (18 characters) listed no Comeet positions and does not mention Comeet');
  });

  it('reads the Comeet Careers API when the page draws its list with the widget', async () => {
    const head = `<script>window.comeetInit = function() { COMEET.init({ "token": "5E7236A0BCE5E7295111B55E70BCE", "company-uid": "e5.007", "company-name": "Pluto" }); };</script><div id="positions"></div>`;
    expect(comeetConfig(head)).toEqual({ uid: 'E5.007', token: '5E7236A0BCE5E7295111B55E70BCE' });
    expect(comeetConfig('<script>COMEET.init({"company-uid":"E5.007"})</script>')).toBeNull();
    expect(comeetConfig('<script id="comeet_script-js-extra"> var comeetvar = {"comeet_token":"ABCDEF0123456789ABCDEF","comeet_uid":"7B.007","comeet_color":""};</script>')).toEqual({ uid: '7B.007', token: 'ABCDEF0123456789ABCDEF' });
    const api = comeetApiUrl('E5.007', '5E7236A0BCE5E7295111B55E70BCE');
    expect(api).toBe('https://www.comeet.co/careers-api/2.0/company/E5.007/positions?token=5E7236A0BCE5E7295111B55E70BCE');
    const positions = [
      { uid: '87.405', name: 'Account Executive, Austin', department: 'Sales', workplace_type: 'Hybrid', employment_type: 'Full-time', time_updated: '2026-12-01T10:00:00Z', company_name: 'Pluto Security', url_active_page: 'https://pluto.example/careers/co/austin/87.405/account-executive-austin/all', url_comeet_hosted_page: 'https://www.comeet.co/jobs/pluto/E5.007/account-executive-austin/87.405', location: { name: 'Austin, TX', city: 'Austin', state: 'TX', country: 'US', is_remote: false } },
      { uid: '87.406', name: 'Detection Engineer', workplace_type: 'Remote', location: { city: 'Tel Aviv', country: 'IL' } },
      { uid: '', name: 'No uid' },
    ];
    const stale = readComeetApi([{ uid: '1A.001', name: 'CSM', workplace_type: 'On-site', location: { name: 'Tel Aviv', is_remote: true } }, { uid: '1A.002', name: 'AE', location: { name: 'US', is_remote: true } }], 'b');
    expect(stale.roles.map(r => r.remote)).toEqual([false, true]);
    expect(readComeetApi(positions, 'pluto.example/careers/')).toEqual({ boardName: 'Pluto Security', text: '', roles: [
      expect.objectContaining({ id: 'comeet:pluto.example/careers/:87.405', title: 'Account Executive, Austin', team: 'Sales', location: 'Austin, TX', remote: false, employmentType: 'Full-time', postedAt: null, url: 'https://pluto.example/careers/co/austin/87.405/account-executive-austin/all' }),
      expect.objectContaining({ id: 'comeet:pluto.example/careers/:87.406', location: 'Tel Aviv, IL', remote: true, url: 'https://pluto.example/careers/' }),
    ] });
    const web = fakeWeb({ 'https://pluto.example/careers/': head, [api]: JSON.stringify(positions) });
    expect((await readBoard({ ats: 'comeet', board: 'pluto.example/careers/' }, web.get)).roles).toHaveLength(2);
    await expect(readBoard({ ats: 'comeet', board: 'pluto.example/careers/' }, fakeWeb({ 'https://pluto.example/careers/': head }).get)).rejects.toThrow('The Comeet Careers API for company E5.007 answered HTTP 404');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(readBoard({ ats: 'comeet', board: 'x.example/jobs/' }, fakeWeb({ 'https://x.example/jobs/': '<script src="//www.comeet.co/careers-api/api.js"></script>' }).get)).rejects.toThrow('listed no Comeet positions and mentions Comeet but gave no company uid and token');
      expect(warn).toHaveBeenCalledWith('Comeet board x.example/jobs/ mentions Comeet without a readable uid and token: <script src="//www.comeet.co/careers-api/api.js"></script>');
    } finally {
      warn.mockRestore();
    }
    const long = `${'ab '.repeat(100)}comeet ${'cd '.repeat(10)} KEY1234567890ABCDEFGHIJKLMN ${'ef '.repeat(100)}comeet comeet${' gh'.repeat(5)}`;
    const found = comeetMentions(long);
    expect(found).toHaveLength(2);
    expect(found[0].length).toBeLessThanOrEqual(240);
    expect(found[0]).toContain('[long]');
    expect(found[0]).not.toContain('KEY1234567890');
    expect(found[1]).toMatch(/^(ef |f ef )/);
    expect(found[1]).toContain('comeet comeet gh gh gh gh gh');
  });

  it('uses the careers page itself as the board when it lists Comeet positions', async () => {
    const web = fakeWeb({ 'https://pluto.example/careers/': comeetPage });
    const pluto: StartupCompany = { id: 'pluto', name: 'Pluto Security', focus: '', location: 'US', careersUrl: 'https://pluto.example/careers/', noGuess: true };
    const result = await resolveCompany(pluto, web.get);
    expect(result).toMatchObject({ status: 'ok', board: { ats: 'comeet', board: 'pluto.example/careers/' }, message: '3 open roles on comeet, linked from the careers page' });
    const widget = fakeWeb({ 'https://w.example/careers/': '<script>COMEET.init({"token":"ABCDEF0123456789","company-uid":"E5.007"})</script>', [comeetApiUrl('E5.007', 'ABCDEF0123456789')]: JSON.stringify([{ uid: '1A.2B3', name: 'Analyst', location: { name: 'NYC' } }]) });
    expect(await resolveCompany({ ...pluto, id: 'w', careersUrl: 'https://w.example/careers/' }, widget.get)).toMatchObject({ status: 'ok', board: { ats: 'comeet', board: 'w.example/careers/' } });
  });
});

const sitePage = `<html><head><meta property="og:site_name" content="hosted·ai"></head><body>
  <nav><a href="/">Home</a><a href="/careers">Careers</a><a href="/careers/benefits">Benefits</a><a href="/blog/gpu-pricing">Blog</a><a href="https://jobs.example.com/careers/elsewhere">Other site</a></nav>
  <div class="w-dyn-list"><div role="list" class="w-dyn-items">
    <div role="listitem" class="w-dyn-item"><div class="job-card"><div class="job-title">Digital Marketing Manager</div><div class="job-meta"><div>Marketing</div><div>Bengaluru, India</div><div>Full-Time</div></div><a href="/careers/digital-marketing-manager" class="button">Apply Now</a></div></div>
    <div role="listitem" class="w-dyn-item"><div class="job-card"><h3>Director, Enterprise Sales (SF Bay Area)</h3><p>Sales</p><p>San Francisco, US</p><p>Full-Time</p><a href="https://www.hosted.ai/careers/director-enterprise-sales-sf-bay-area/">Apply Now</a></div></div>
    <div role="listitem" class="w-dyn-item"><a href="/careers/devrel-community-lead"><span>Remote</span><span>Apply Now</span></a></div>
  </div></div></body></html>`;

describe('careers pages on the company site', () => {
  it('reads roles linked one level below the careers path, with titles from the card', () => {
    const read = readSiteHtml(sitePage, 'www.hosted.ai/careers');
    expect(read.boardName).toBe('hosted·ai');
    expect(read.roles).toEqual([
      expect.objectContaining({ id: 'site:hosted.ai:digital-marketing-manager', title: 'Digital Marketing Manager', team: 'Marketing', location: 'Bengaluru, India', remote: false, employmentType: 'Full-time', url: 'https://www.hosted.ai/careers/digital-marketing-manager' }),
      expect.objectContaining({ id: 'site:hosted.ai:director-enterprise-sales-sf-bay-area', title: 'Director, Enterprise Sales (SF Bay Area)', team: 'Sales', location: 'San Francisco, US', url: 'https://www.hosted.ai/careers/director-enterprise-sales-sf-bay-area' }),
      expect.objectContaining({ id: 'site:hosted.ai:devrel-community-lead', title: 'Devrel Community Lead', location: 'Remote', remote: true, employmentType: null }),
    ]);
  });

  it('keeps the team out of the title, splits dotted lines and skips index pages, as the live pages showed', () => {
    const hosted = `<div class="w-dyn-item"><div class="job-name"><div>Director, GPUaaS Sales (Europe &amp; Africa)</div><div>Sales</div></div><div>Europe &amp; Africa</div><div>Full-Time</div><a href="/careers/director-gpuaas-sales-europe-africa">Apply Now</a></div>
      <div class="w-dyn-item"><div class="job-name"><div>Digital Marketing Manager</div><div>Marketing</div></div><div>Bengaluru, India</div><a href="/careers/digital-marketing-manager">Apply Now</a></div>`;
    expect(readSiteHtml(hosted, 'www.hosted.ai/careers').roles).toEqual([
      expect.objectContaining({ title: 'Director, GPUaaS Sales (Europe & Africa)', team: 'Sales', location: 'Europe & Africa', employmentType: 'Full-time' }),
      expect.objectContaining({ title: 'Digital Marketing Manager', team: 'Marketing', location: 'Bengaluru, India' }),
    ]);
    const vurvey = `<a href="/careers/growth-operative"><h3>Growth Operative</h3><p>Customers · full-time</p><p>Cincinnati, OH</p></a><a href="/careers/sales-product-marketer"><h3>Sales &amp; Product Marketer</h3><p>Members · full-time</p></a>`;
    expect(readSiteHtml(vurvey, 'vurvey.com/careers/').roles).toEqual([
      expect.objectContaining({ title: 'Growth Operative', team: 'Customers', employmentType: 'Full-time', location: 'Cincinnati, OH' }),
      expect.objectContaining({ title: 'Sales & Product Marketer', team: 'Members', location: 'Not listed' }),
    ]);
    const novisto = `<section><h2>Driven by purpose?</h2><p>Careers</p><a href="/company/careers/job-openings">See our job openings</a><a href="/company/careers/open-positions">Open positions</a></section>`;
    expect(readSiteHtml(novisto, 'novisto.com/company/careers').roles).toEqual([]);
  });

  it('reads roles a careers page links under its own jobs section, as Netris does', () => {
    const netris = `<main><h1>Careers at Netris</h1>
      <div class="job"><h3>Senior Software Engineer</h3><p>Remote</p><a href="https://netris.io/jobs/senior-software-engineer/">Learn more</a></div>
      <div class="job"><h3>Sales Director, US</h3><p>Remote, US</p><a href="/jobs/sales-director-us/">Learn more</a></div>
      <a href="/jobs/">All jobs</a><a href="/blog/why-netris/">Blog</a><a href="/jobs/senior-software-engineer/apply/">Apply</a></main>`;
    expect(readSiteHtml(netris, 'netris.io/careers/').roles).toEqual([
      expect.objectContaining({ id: 'site:netris.io:senior-software-engineer', title: 'Senior Software Engineer', location: 'Remote', remote: true, url: 'https://netris.io/jobs/senior-software-engineer' }),
      expect.objectContaining({ id: 'site:netris.io:sales-director-us', title: 'Sales Director, US', location: 'Remote, US', url: 'https://netris.io/jobs/sales-director-us' }),
    ]);
    // A jobs section on another site, or a section that is not about jobs, never counts.
    expect(readSiteHtml('<a href="https://other.example/jobs/engineer">Engineer</a><a href="/news/launch-day">Launch</a>', 'acme.example/careers').roles).toEqual([]);
  });

  it('ignores pages with no role links and never counts other sections of the site', () => {
    expect(readSiteHtml('<a href="/careers">Careers</a><a href="/about/team-member">x</a><a href="/careers/benefits">Benefits</a>', 'acme.example/careers').roles).toEqual([]);
    expect(readSiteHtml('<a href="/careers/engineer">Engineer</a>', 'acme.example/').roles).toEqual([]);
  });

  it('reads the careers page as a board, respects robots.txt and says why an empty page failed', async () => {
    expect(ATS_LIST).not.toContain('site');
    expect(boardUrl({ ats: 'site', board: 'www.hosted.ai/careers' })).toBe('https://www.hosted.ai/careers');
    const read = await readBoard({ ats: 'site', board: 'www.hosted.ai/careers' }, fakeWeb({ 'https://www.hosted.ai/careers': sitePage }).get);
    expect(read.roles).toHaveLength(3);
    const blocked = fakeWeb({ 'https://shy.example/robots.txt': 'User-agent: *\nDisallow: /careers', 'https://shy.example/careers': sitePage });
    await expect(readBoard({ ats: 'site', board: 'shy.example/careers' }, blocked.get)).rejects.toThrow('disallows automated reading');
    expect(blocked.calls).not.toContain('https://shy.example/careers');
    await expect(readBoard({ ats: 'site', board: 'empty.example/careers' }, fakeWeb({ 'https://empty.example/careers': '<p>No openings</p>' }).get)).rejects.toThrow('The careers page (18 characters) linked to no role pages under /careers');
  });

  it('uses the careers page as the board only when it links to no hosted board', async () => {
    const hosted: StartupCompany = { id: 'hostedai', name: 'hosted·ai', focus: '', location: 'Global', careersUrl: 'https://www.hosted.ai/careers', noGuess: true };
    const result = await resolveCompany(hosted, fakeWeb({ 'https://www.hosted.ai/careers': sitePage }).get);
    expect(result).toMatchObject({ status: 'ok', board: { ats: 'site', board: 'www.hosted.ai/careers' }, message: "3 open roles on the company's careers page" });
    const withBoard = sitePage.replace('</body>', '<a href="https://jobs.ashbyhq.com/hostedai">All jobs</a></body>');
    const web = fakeWeb({ 'https://www.hosted.ai/careers': withBoard, [boardUrl({ ats: 'ashby', board: 'hostedai' })]: JSON.stringify({ jobs: [] }) });
    expect(await resolveCompany(hosted, web.get)).toMatchObject({ status: 'ok', board: { ats: 'ashby', board: 'hostedai' } });
  });
});

describe('Y Combinator company pages', () => {
  const page = (props: unknown) => `<html><body><div id="app" data-page="${JSON.stringify({ component: 'CompanyJobsPage', props }).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></div></body></html>`;
  const ycInstinct = page({
    company: { name: 'Instinct', website: 'https://instinct.com' },
    jobPostings: [
      { id: 101, title: 'Founding Engineer', url: '/companies/instinct/jobs/AbC12-founding-engineer', location: 'San Francisco, CA, US', type: 'Full-time', salaryRange: '$180K - $250K', role: 'Engineering', createdAt: '2026-12-01T00:00:00Z' },
      { id: 102, title: 'Product Designer', url: 'https://www.ycombinator.com/companies/instinct/jobs/XyZ9-product-designer', location: 'Remote (US)', type: 'fulltime', salaryRange: '' },
      { id: 103, title: 'Elsewhere', url: '/companies/other/jobs/Q1-elsewhere' },
    ],
  });

  it('reads openings, pay and the company website from the page data', () => {
    const read = readYcHtml(ycInstinct, 'instinct');
    expect(read).toMatchObject({ boardName: 'Instinct', website: 'https://instinct.com' });
    expect(read.roles).toEqual([
      expect.objectContaining({ id: 'yc:instinct:AbC12', title: 'Founding Engineer', team: 'Engineering', location: 'San Francisco, CA, US', remote: false, employmentType: 'Full-time', payMin: 180000, payMax: 250000, currency: 'USD', payInterval: 'year', postedAt: '2026-12-01T00:00:00.000Z', url: 'https://www.ycombinator.com/companies/instinct/jobs/AbC12-founding-engineer' }),
      expect.objectContaining({ id: 'yc:instinct:XyZ9', title: 'Product Designer', remote: true, employmentType: 'Full-time', payMin: null }),
    ]);
  });

  it('falls back to role links when the page carries no data', () => {
    const html = '<a href="/companies/normal/jobs/Ab1-machinist">Machinist</a><a href="/companies/normal/jobs/Ab1-machinist">Apply</a><a href="/companies/normal">Normal</a>';
    expect(readYcHtml(html, 'normal').roles).toEqual([expect.objectContaining({ id: 'yc:normal:Ab1', title: 'Machinist', url: 'https://www.ycombinator.com/companies/normal/jobs/Ab1-machinist' })]);
  });

  it('reads pay written as hourly or thousands and drops pay it cannot place', () => {
    expect(ycPay('$90/hr - $120/hr')).toEqual({ payMin: 90, payMax: 120, currency: 'USD', payInterval: 'hour' });
    expect(ycPay('€60K – €80K')).toMatchObject({ payMin: 60000, payMax: 80000, currency: 'EUR', payInterval: 'year' });
    expect(ycPay('$500 - $900')).toMatchObject({ payMin: null });
    expect(ycPay('0.5% - 1.0%')).toMatchObject({ payMin: null });
  });

  it('reads a named YC page only when it belongs to the company the seed knows', async () => {
    const instinct: StartupCompany = { id: 'instinct', name: 'Instinct', focus: '', location: 'SF', careersUrl: 'https://instinct.com/', ats: 'yc', board: 'instinct', noGuess: true };
    const web = fakeWeb({ 'https://www.ycombinator.com/robots.txt': 'User-agent: *\nDisallow: /search', 'https://www.ycombinator.com/companies/instinct/jobs': ycInstinct, 'https://instinct.com/': '<p>Hi</p>' });
    const ok = await resolveCompany(instinct, web.get);
    expect(ok).toMatchObject({ status: 'ok', board: { ats: 'yc', board: 'instinct' }, message: '2 open roles on yc' });
    const namesake = await resolveCompany({ ...instinct, careersUrl: 'https://instinct.example/' }, fakeWeb({ 'https://www.ycombinator.com/companies/instinct/jobs': ycInstinct }).get);
    expect(namesake.status).toBe('no-board');
    expect(namesake.message).toContain('The page belongs to instinct.com, not instinct.example.');
    const blocked = fakeWeb({ 'https://www.ycombinator.com/robots.txt': 'User-agent: *\nDisallow: /companies', 'https://www.ycombinator.com/companies/instinct/jobs': ycInstinct });
    expect((await resolveCompany({ ...instinct, careersUrl: undefined }, blocked.get)).message).toContain('disallows automated reading');
    expect(blocked.calls).not.toContain('https://www.ycombinator.com/companies/instinct/jobs');
  });
});

describe('matching a company to a board', () => {
  const acme: StartupCompany = { id: 'acme', name: 'Acme Robotics', focus: 'Rockets', location: 'SF', careersUrl: 'https://www.acmerockets.com/careers' };

  it('guesses slugs from the name and the careers domain', () => {
    expect(guessSlugs(acme)).toEqual(['acmerobotics', 'acme-robotics', 'acme', 'acmerockets']);
  });

  it('trusts a guessed board only when the company name shows up', () => {
    const read = readAshby(ashby, 'acme');
    expect(boardMatches({ ...acme, name: 'Acme Labs' }, read)).toBe(false);
    expect(boardMatches({ ...acme, name: 'Acme' }, read)).toBe(false);
    expect(boardMatches({ ...acme, name: 'Acmes' }, read)).toBe(false);
    expect(boardMatches({ ...acme, name: 'Open' }, { ...read, boardName: 'Open' })).toBe(true);
    const named = { ...read, text: 'Acme Robotics is hiring. Acme Robotics ships. At Acme Robotics we test.' };
    expect(boardMatches(acme, named)).toBe(true);
  });
});

function fakeWeb(pages: Record<string, string>) {
  const calls: string[] = [];
  const get = async (url: string) => {
    calls.push(url);
    if (url in pages) return pages[url];
    throw new Error('HTTP 404');
  };
  return { get, calls };
}

describe('resolving and collecting', () => {
  const now = new Date('2026-11-23T12:00:00Z');

  it('follows the seed board, then careers page links, and gives up cleanly', async () => {
    const web = fakeWeb({
      'https://api.ashbyhq.com/posting-api/job-board/omni?includeCompensation=true': JSON.stringify(ashby),
      'https://beta.example/careers': '<a href="https://jobs.lever.co/beta">jobs</a>',
      'https://api.lever.co/v0/postings/beta?mode=json': JSON.stringify([{ id: 'l1', text: 'PM', categories: {}, hostedUrl: 'https://jobs.lever.co/beta/l1' }]),
    });
    expect(await resolveCompany({ id: 'omni', name: 'Omni', focus: '', location: '', ats: 'ashby', board: 'omni' }, web.get)).toMatchObject({ status: 'ok', board: { ats: 'ashby', board: 'omni' } });
    expect(await resolveCompany({ id: 'beta', name: 'Beta', focus: '', location: '', careersUrl: 'https://beta.example/careers' }, web.get)).toMatchObject({ status: 'ok', board: { ats: 'lever', board: 'beta' } });
    expect(await resolveCompany({ id: 'zed', name: 'Zed', focus: '', location: '' }, web.get)).toMatchObject({ status: 'no-board', board: null });
  });

  it('reads a Recruitee careers site on the company domain when no subdomain answers', async () => {
    const web = fakeWeb({
      'https://careers.tekst.example/': '<link href="https://d10zminp1cyta8.cloudfront.net/x.css"><script src="https://recruiteecdn.com/app.js"></script>',
      'https://careers.tekst.example/api/offers/': JSON.stringify({ offers: [{ id: 1, title: 'Forward deployed engineer', careers_url: 'https://careers.tekst.example/o/fde' }] }),
    });
    const tekst: StartupCompany = { id: 'tekst', name: 'Tekst', focus: '', location: 'EU', careersUrl: 'https://careers.tekst.example/', ats: 'recruitee', board: 'tekst' };
    expect(await resolveCompany(tekst, web.get)).toMatchObject({ status: 'ok', board: { ats: 'recruitee', board: 'careers.tekst.example' } });
    expect(web.calls).toContain('https://tekst.recruitee.com/api/offers/');
  });

  it('says why a board named in the seed did not answer', async () => {
    const web = fakeWeb({ 'https://boards-api.greenhouse.io/v1/boards/fal/jobs?content=true': '<html>moved</html>' });
    const fal: StartupCompany = { id: 'fal', name: 'fal', focus: '', location: 'SF', ats: 'greenhouse', board: 'fal', noGuess: true };
    expect((await resolveCompany(fal, web.get)).message).toBe('No careers page or public job board is known yet. The named greenhouse board fal did not answer (Board did not answer with JSON.).');
    expect((await resolveCompany({ ...fal, board: 'gone' }, web.get)).message).toContain('board gone did not answer (HTTP 404, and the hosted board answered HTTP 404, and the EU hosted board answered HTTP 404)');
  });

  it('respects a careers page that robots.txt disallows', async () => {
    const web = fakeWeb({ 'https://gamma.example/robots.txt': 'User-agent: *\nDisallow: /careers', 'https://gamma.example/careers': '<a href="https://jobs.lever.co/gamma">x</a>' });
    expect(await resolveCompany({ id: 'gamma', name: 'Gamma', focus: '', location: '', careersUrl: 'https://gamma.example/careers' }, web.get)).toMatchObject({ status: 'blocked' });
    expect(web.calls).not.toContain('https://gamma.example/careers');
  });

  it('stores roles in their own tables, keeps first seen dates and serves them read only', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      const companies: StartupCompany[] = [
        { id: 'omni', name: 'Omni', focus: 'Analytics', location: 'Global', ats: 'ashby', board: 'omni', fastestRank: 27 },
        { id: 'zed', name: 'Zed', focus: 'Editors', location: 'SF' },
      ];
      const web = fakeWeb({ 'https://api.ashbyhq.com/posting-api/job-board/omni?includeCompensation=true': JSON.stringify(ashby) });
      expect(await collectStartups(db, { get: web.get, now, companies })).toMatchObject({ companies: 2, withBoards: 1, roles: 1, checked: 2 });
      const later = new Date(now.getTime() + 2 * 3_600_000);
      const again = fakeWeb({ 'https://api.ashbyhq.com/posting-api/job-board/omni?includeCompensation=true': JSON.stringify(ashby) });
      expect(await collectStartups(db, { get: again.get, now: later, companies })).toMatchObject({ checked: 1 });
      const [job] = await startupJobs(db);
      expect(job).toMatchObject({ companyId: 'omni', firstSeenAt: now.toISOString(), remote: true });
      const failing = fakeWeb({});
      await collectStartups(db, { get: failing.get, now: new Date(later.getTime() + 3_600_000), companies });
      expect(await startupJobs(db)).toHaveLength(1);
      expect(await startupOverview(db, later)).toMatchObject({ roles: 1, withBoards: 1, remoteRoles: 1 });
    } finally {
      close();
    }
  });

  it('says why a board found on an earlier run stopped answering', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      const text = 'Amca builds aircraft parts. Amca is hiring. Join Amca.';
      const board = JSON.stringify({ jobs: [{ id: 1, title: 'Electrical Design Engineer', location: { name: 'El Segundo, CA' }, content: text }] });
      const amca: StartupCompany = { id: 'amca', name: 'Amca', focus: 'Aircraft parts', location: 'El Segundo' };
      const ok = fakeWeb({ 'https://boards-api.greenhouse.io/v1/boards/amca/jobs?content=true': board, 'https://boards-api.greenhouse.io/v1/boards/amca': JSON.stringify({ name: 'Amca' }) });
      expect(await collectStartups(db, { get: ok.get, now, companies: [amca] })).toMatchObject({ roles: 1 });
      const down = async (url: string): Promise<string> => { throw new Error(url.includes('greenhouse') ? 'HTTP 503' : 'HTTP 404'); };
      await collectStartups(db, { get: down, now: new Date(now.getTime() + 3_600_000), companies: [amca] });
      expect((await startupCompanies(db)).find(c => c.id === 'amca')).toMatchObject({ status: 'error', roleCount: 1, message: 'The greenhouse board did not answer this time (HTTP 503); earlier roles are kept for now.' });
      await collectStartups(db, { get: down, now: new Date(now.getTime() + 2 * 86_400_000), companies: [amca] });
      expect((await startupCompanies(db)).find(c => c.id === 'amca')).toMatchObject({ status: 'no-board', roleCount: 0, message: 'No careers page or public job board is known yet. The greenhouse board amca found earlier did not answer (HTTP 503).' });
    } finally {
      close();
    }
  });

  it('drops careers page roles at once when the page answers with no role links', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      const novisto: StartupCompany = { id: 'novisto', name: 'Novisto', focus: '', location: 'Montreal', careersUrl: 'https://novisto.example/careers' };
      const first = fakeWeb({ 'https://novisto.example/careers': '<a href="/careers/esg-analyst"><h3>ESG Analyst</h3></a>' });
      expect(await collectStartups(db, { get: first.get, now, companies: [novisto] })).toMatchObject({ roles: 1, withBoards: 1 });
      const empty = fakeWeb({ 'https://novisto.example/careers': '<p>No openings right now</p>' });
      expect(await collectStartups(db, { get: empty.get, now: new Date(now.getTime() + 3_600_000), companies: [novisto] })).toMatchObject({ roles: 0, withBoards: 0 });
      // A page that cannot be reached at all still keeps its roles for a day.
      await collectStartups(db, { get: first.get, now: new Date(now.getTime() + 2 * 86_400_000), companies: [novisto] });
      const down = async (): Promise<string> => { throw new Error('HTTP 503'); };
      await collectStartups(db, { get: down, now: new Date(now.getTime() + 2 * 86_400_000 + 3_600_000), companies: [novisto] });
      expect((await startupCompanies(db)).find(c => c.id === 'novisto')).toMatchObject({ status: 'error', roleCount: 1 });
    } finally {
      close();
    }
  });

  it('drops roles from a guessed board once the company is marked noGuess', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      const text = 'Radiant builds things. Radiant is hiring. Join Radiant.';
      const web = fakeWeb({ 'https://api.ashbyhq.com/posting-api/job-board/radiant?includeCompensation=true': JSON.stringify({ jobs: [{ id: 'r1', title: 'SRE', location: 'UK', descriptionPlain: text }, { id: 'r2', title: 'PM', location: 'UK', descriptionPlain: text }, { id: 'r3', title: 'AE', location: 'UK', descriptionPlain: text }] }) });
      const radiant: StartupCompany = { id: 'radiant', name: 'Radiant', focus: 'Microreactors', location: 'El Segundo' };
      expect(await collectStartups(db, { get: web.get, now, companies: [radiant] })).toMatchObject({ roles: 3 });
      expect(await collectStartups(db, { get: web.get, now: new Date(now.getTime() + 3_600_000), companies: [{ ...radiant, noGuess: true }] })).toMatchObject({ roles: 0, withBoards: 0 });
    } finally {
      close();
    }
  });

  it('answers the StartupAtlas API on a snapshot that has never collected startups', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      const fetcher = freeFetch(db);
      const companies = await (await fetcher(new Request('https://atlas.test/api/startups/companies'))).json() as any[];
      expect(companies).toHaveLength(STARTUP_COMPANIES.length);
      expect(companies.every(c => c.roleCount === 0 && c.status === 'pending')).toBe(true);
      expect(await (await fetcher(new Request('https://atlas.test/api/startups/jobs'))).json()).toEqual([]);
      expect((await fetcher(new Request('https://atlas.test/api/startups/jobs', { method: 'POST' }))).status).not.toBe(200);
    } finally {
      close();
    }
  });
});

describe('the company list', () => {
  it('has unique ids, both lists and the two companies that appear in both', () => {
    const ids = STARTUP_COMPANIES.map(c => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(STARTUP_COMPANIES.filter(c => c.fastestRank)).toHaveLength(32);
    expect(STARTUP_COMPANIES.filter(c => c.tier)).toHaveLength(92);
    expect(STARTUP_COMPANIES.filter(c => c.fastestRank && c.tier).map(c => c.name).sort()).toEqual(['Baseten', 'Factory']);
  });

  it('names a supported board system and a slug for every seeded board', () => {
    const seeded = STARTUP_COMPANIES.filter(c => c.ats || c.board);
    expect(seeded.every(c => c.ats && (ATS_LIST.includes(c.ats) || c.ats === 'yc') && c.board && c.board.trim() === c.board)).toBe(true);
    expect(STARTUP_COMPANIES.find(c => c.id === 'radiant')).toMatchObject({ ats: 'ashby', board: 'radiant-industries', noGuess: true });
    expect(STARTUP_COMPANIES.find(c => c.id === 'stoke-space')).toMatchObject({ ats: 'greenhouse', board: 'stokespacetechnologies' });
    expect(STARTUP_COMPANIES.find(c => c.id === 'bitwise')).toMatchObject({ ats: 'rippling', board: 'bitwise-asset-management-inc' });
    expect(STARTUP_COMPANIES.find(c => c.id === 'fab2')).toMatchObject({ ats: 'ashby', board: 'fab2' });
    // Both moved to Ashby after their Greenhouse boards went away.
    expect(STARTUP_COMPANIES.find(c => c.id === 'amca')).toMatchObject({ ats: 'ashby', board: 'Amca' });
    expect(STARTUP_COMPANIES.find(c => c.id === 'beacon-software')).toMatchObject({ ats: 'ashby', board: 'beaconholdings' });
    // Lumaril's postings apply through jobs.lever.co/lumaril-corporation.
    expect(STARTUP_COMPANIES.find(c => c.id === 'lumaril')).toMatchObject({ ats: 'lever', board: 'lumaril-corporation' });
    // Quadrillion Labs posts its New York roles on jobs.ashbyhq.com/quadrillion-labs.
    expect(STARTUP_COMPANIES.find(c => c.id === 'quadrillion')).toMatchObject({ ats: 'ashby', board: 'quadrillion-labs' });
    expect(STARTUP_COMPANIES.find(c => c.id === 'pluto-security')).toMatchObject({ ats: 'comeet', board: 'pluto.security/careers/' });
    // The YC pages named instinct and normal belong to other companies
    // (instinct-space.com and normal.ai), so neither is named.
    expect(STARTUP_COMPANIES.find(c => c.id === 'instinct')?.ats).toBeUndefined();
    expect(STARTUP_COMPANIES.find(c => c.id === 'normal')?.ats).toBeUndefined();
  });
});
