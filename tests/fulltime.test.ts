import { describe, expect, it } from 'vitest';
import { boardContracts, boardFromUrl, cleanCompanyName, collapseRoles, contractBoardKey, hotBoards, inUsOrRemote, internalBoard, mergeBoards, mergeRoles, parseAshby, parseGreenhouse, parseLever, readBoard, roleFamily, type FullTimeRole } from '../server/fulltime';
import { ago, filterRoles, sortRoles, DEFAULT_FILTERS } from '../src/fulltime/data';

const now = '2026-12-27T20:00:00.000Z';
const hoursAgo = (h: number) => new Date(Date.parse(now) - h * 3_600_000).toISOString();

describe('which titles belong in the Full-time tab', () => {
  it('keeps the requested role types', () => {
    expect(roleFamily('Data Engineer')).toBe('Data');
    expect(roleFamily('Data Scientist, Identity')).toBe('Data');
    expect(roleFamily('Analytics Engineer')).toBe('Data');
    expect(roleFamily('Machine Learning Engineer, Ranking')).toBe('AI/ML');
    expect(roleFamily('ML Engineer')).toBe('AI/ML');
    expect(roleFamily('AI Engineer')).toBe('AI/ML');
    expect(roleFamily('Applied Scientist')).toBe('AI/ML');
    expect(roleFamily('Research Scientist, Interpretability')).toBe('Research');
    expect(roleFamily('UX Researcher')).toBe('Research');
    expect(roleFamily('Data Analyst')).toBe('Analyst');
    expect(roleFamily('Business Analyst')).toBe('Analyst');
    expect(roleFamily('Software Engineer, Infrastructure')).toBe('Software');
    expect(roleFamily('Full Stack Software Engineer')).toBe('Software');
    expect(roleFamily('Backend Engineer')).toBe('Software');
    expect(roleFamily('Engineer, Software II')).toBe('Software');
  });
  it('drops seniority and non-full-time titles', () => {
    for (const t of ['Senior Data Engineer', 'Sr. Software Engineer', 'Staff Machine Learning Engineer', 'Principal Data Scientist', 'Lead Analyst', 'Engineering Manager, Data', 'Director of Research', 'Software Engineer Intern', 'Head of Data', 'VP Engineering', 'Data Science Internship', 'Senior Product Manager', 'Director of Marketing', 'Sales Manager', 'Head of People']) expect(roleFamily(t)).toBeNull();
  });
  it('covers the same kinds of work as the contract feed', () => {
    const cases: [string, string][] = [
      ['DevOps Engineer', 'Engineering & IT'], ['Site Reliability Engineer', 'Engineering & IT'], ['Founding Engineer', 'Engineering & IT'], ['IT Support Specialist', 'Engineering & IT'], ['QA Engineer', 'Engineering & IT'],
      ['Product Designer', 'Design & Creative'], ['UX Designer', 'Design & Creative'], ['Copywriter', 'Design & Creative'],
      ['Product Manager', 'Product'], ['Technical Program Manager', 'Product'], ['Project Coordinator', 'Product'],
      ['Recruiter', 'Business & Operations'], ['Operations Associate', 'Business & Operations'], ['Customer Success Manager', 'Business & Operations'], ['Executive Assistant', 'Business & Operations'],
      ['Staff Accountant', 'Finance & Accounting'], ['Tax Associate', 'Finance & Accounting'], ['Payroll Specialist', 'Finance & Accounting'],
      ['Account Executive', 'Marketing & Sales'], ['Sales Development Representative', 'Marketing & Sales'], ['Growth Marketing Manager', 'Marketing & Sales'], ['Lead Generation Specialist', 'Marketing & Sales'],
      ['Clinical Research Coordinator', 'Research'], ['Registered Nurse', 'Science & Healthcare'], ['Scientist, Protein Engineering', 'Science & Healthcare'], ['Lab Technician', 'Science & Healthcare'],
    ];
    for (const [title, family] of cases) expect([title, roleFamily(title)]).toEqual([title, family]);
  });
});

describe('United States or remote', () => {
  it('reads US places, remote roles and foreign places correctly', () => {
    expect(inUsOrRemote('San Francisco, CA', false)).toBe(true);
    expect(inUsOrRemote('Austin, Texas', false)).toBe(true);
    expect(inUsOrRemote('Remote - US', true)).toBe(true);
    expect(inUsOrRemote('Remote', true)).toBe(true);
    expect(inUsOrRemote('New York City', false)).toBe(true);
    expect(inUsOrRemote('London, UK', false)).toBe(false);
    expect(inUsOrRemote('Remote - Canada', true)).toBe(false);
    expect(inUsOrRemote('Bangalore, IN', false)).toBe(false);
    expect(inUsOrRemote('Toronto / San Francisco, CA', false)).toBe(true);
    expect(inUsOrRemote('Remote', true, 'United Kingdom')).toBe(false);
    expect(inUsOrRemote('Singapore, Singapore', false, 'SG')).toBe(false);
    expect(inUsOrRemote('Chicago, IL', false, 'US')).toBe(true);
    expect(inUsOrRemote('Berlin', true)).toBe(false);
  });
});

describe('reading the three job board APIs', () => {
  it('reads Ashby with pay and skips unlisted, contract and foreign roles', () => {
    const body = JSON.stringify({ jobs: [
      { id: 'a1', title: 'Data Engineer', location: 'New York, NY', isRemote: false, workplaceType: 'Hybrid', publishedAt: hoursAgo(5), employmentType: 'FullTime', jobUrl: 'https://jobs.ashbyhq.com/acme/a1', team: 'Data', address: { postalAddress: { addressCountry: 'United States' } }, compensation: { scrapeableCompensationSalarySummary: '$140K - $170K' } },
      { id: 'a2', title: 'Data Engineer', location: 'London, UK', isRemote: false, publishedAt: hoursAgo(5), employmentType: 'FullTime', jobUrl: 'https://jobs.ashbyhq.com/acme/a2', address: { postalAddress: { addressCountry: 'United Kingdom' } } },
      { id: 'a3', title: 'Software Engineer', location: 'Remote', isRemote: true, publishedAt: hoursAgo(5), employmentType: 'Contract', jobUrl: 'https://jobs.ashbyhq.com/acme/a3' },
      { id: 'a4', title: 'Software Engineer', location: 'Remote', isRemote: true, isListed: false, publishedAt: hoursAgo(5), jobUrl: 'https://jobs.ashbyhq.com/acme/a4' },
    ] });
    const roles = parseAshby({ ats: 'ashby', slug: 'acme', company: 'Acme' }, body, now);
    expect(roles).toHaveLength(1);
    expect(roles[0]).toMatchObject({ id: 'ashby:acme:a1', company: 'Acme', family: 'Data', pay: '$140K - $170K', team: 'Data', remote: false });
  });

  it('reads Greenhouse from first_published, not the edit date', () => {
    const body = JSON.stringify({ jobs: [{ id: 9, title: 'Machine Learning Engineer', location: { name: 'Remote - US' }, first_published: hoursAgo(30), updated_at: hoursAgo(1), absolute_url: 'https://stripe.com/jobs/search?gh_jid=9', company_name: 'Stripe' }] });
    const [r] = parseGreenhouse({ ats: 'greenhouse', slug: 'stripe' }, body, now);
    expect(r).toMatchObject({ company: 'Stripe', family: 'AI/ML', remote: true, postedAt: hoursAgo(30) });
  });

  it('reads Lever with its country code and commitment', () => {
    const body = JSON.stringify([
      { id: 'l1', text: 'Data Analyst', createdAt: Date.parse(hoursAgo(3)), country: 'US', workplaceType: 'onsite', categories: { location: 'Denver, CO', commitment: 'Full-time', team: 'Analytics' }, hostedUrl: 'https://jobs.lever.co/plaid/l1' },
      { id: 'l2', text: 'Data Analyst', createdAt: Date.parse(hoursAgo(3)), country: 'SG', categories: { location: 'Singapore', commitment: 'Full-time' }, hostedUrl: 'https://jobs.lever.co/plaid/l2' },
      { id: 'l3', text: 'Data Analyst', createdAt: Date.parse(hoursAgo(3)), country: 'US', categories: { location: 'Denver, CO', commitment: 'Part-time' }, hostedUrl: 'https://jobs.lever.co/plaid/l3' },
    ]);
    const roles = parseLever({ ats: 'lever', slug: 'plaid' }, body, now);
    expect(roles.map(r => r.id)).toEqual(['lever:plaid:l1']);
    expect(roles[0]).toMatchObject({ company: 'Plaid', family: 'Analyst', team: 'Analytics' });
  });

  it('marks postings of one opening with a shared key', () => {
    const gh = JSON.stringify({ jobs: [
      { id: 1, internal_job_id: 77, title: 'Software Engineer', location: { name: 'San Francisco, CA' }, first_published: hoursAgo(2), absolute_url: 'https://x.com/1', company_name: 'Lyft' },
      { id: 2, internal_job_id: 77, title: 'Software Engineer', location: { name: 'New York, NY' }, first_published: hoursAgo(2), absolute_url: 'https://x.com/2', company_name: 'Lyft' },
      { id: 3, internal_job_id: 78, title: 'Software Engineer', location: { name: 'New York, NY' }, first_published: hoursAgo(2), absolute_url: 'https://x.com/3', company_name: 'Lyft' },
    ] });
    expect(parseGreenhouse({ ats: 'greenhouse', slug: 'lyft' }, gh, now).map(r => r.job)).toEqual(['gh77', 'gh77', 'gh78']);
    const posting = (id: string, location: string, description: string) => ({ id, text: 'Data Analyst', createdAt: Date.parse(hoursAgo(3)), country: 'US', categories: { location, commitment: 'Full-time' }, hostedUrl: `https://jobs.lever.co/acme/${id}`, descriptionPlain: description });
    const same = 'Work with the growth team on weekly experiments and the dashboards that track them.';
    const keys = parseLever({ ats: 'lever', slug: 'acme' }, JSON.stringify([posting('a', 'Denver, CO', same), posting('b', 'Austin, TX', same), posting('c', 'Austin, TX', 'Own pricing analysis for the marketplace team and present it to leadership each month.'), posting('d', 'Austin, TX', '')]), now).map(r => r.job);
    expect(keys[0]).toMatch(/^lv[0-9a-f]{16}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(keys[3]).toBeUndefined();
  });

  it('leaves out part-time, per diem, casual and temporary titles on boards with no placement field', () => {
    const titles = ['Casual Sales Ambassador - Promenade Temecula', 'Part Time Certified Nursing Assistant (AM)', 'Retail Sales Associate - Part Time', 'PRN Registered Nurse PreOp/PACU', 'Pharmacist - Per Diem', 'Temporary Sales Associate (Full Time) - Bethesda', 'Merchandising Operations Associate - Temporary Contract', 'Seasonal Operations Associate', 'Registered Nurse', 'Sales Associate (Part-Time or Full-Time)', 'Casual Games Engineer', 'Contract Specialist', 'Data Analyst (Contract)'];
    const body = JSON.stringify({ jobs: titles.map((title, i) => ({ id: i, title, location: { name: 'Austin, TX' }, first_published: hoursAgo(2), absolute_url: `https://job-boards.greenhouse.io/acme/jobs/${i}`, company_name: 'Acme' })) });
    expect(parseGreenhouse({ ats: 'greenhouse', slug: 'acme' }, body, now).map(r => r.title)).toEqual(['Registered Nurse', 'Sales Associate (Part-Time or Full-Time)', 'Casual Games Engineer', 'Contract Specialist']);
  });

  it('skips boards that only employees can apply through', () => {
    for (const slug of ['internaljobsatlush', 'coupanginternal', 'nextinsurancemresandbox', 'remotereferralboardinternaluseonly', 'sanmaremployeeopenings']) expect([slug, internalBoard({ slug })]).toEqual([slug, true]);
    for (const slug of ['lush', 'stripe', 'austininternalmedicine', 'evergreenresidentialemployeeservicescorp']) expect([slug, internalBoard({ slug })]).toEqual([slug, false]);
    expect(internalBoard({ slug: 'cpmjobs' }, 'Chicago Public Media: Internal Totebag')).toBe(true);
    expect(internalBoard({ slug: 'vegajobs' }, 'VEGA Americas Internal Applications')).toBe(true);
    expect(internalBoard({ slug: 'clinic' }, 'Bay Internal Medicine Group')).toBe(false);
    const job = (title: string, company: string) => ({ id: 1, title, location: { name: 'Remote - US' }, first_published: hoursAgo(2), absolute_url: 'https://job-boards.greenhouse.io/x/jobs/1', company_name: company });
    expect(parseGreenhouse({ ats: 'greenhouse', slug: 'internaljobsatlush' }, JSON.stringify({ jobs: [job('Data Analyst', 'Lush')] }), now)).toEqual([]);
    expect(parseGreenhouse({ ats: 'greenhouse', slug: 'lushjobs' }, JSON.stringify({ jobs: [job('Data Analyst', 'Internal Job Board')] }), now)).toEqual([]);
    expect(boardContracts({ ats: 'greenhouse', slug: 'coupanginternal' }, JSON.stringify({ jobs: [job('Software Engineer (Contract)', 'Coupang Internal')] }))).toEqual([]);
    expect(boardContracts({ ats: 'greenhouse', slug: 'coupang' }, JSON.stringify({ jobs: [job('Software Engineer (Contract)', 'Coupang')] }))).toHaveLength(1);
  });

  it('names the company without the careers page or job board wording', () => {
    const cases: [string, string][] = [['Rubrik Job Board', 'Rubrik'], ['HackerRank Careers', 'HackerRank'], ['ATOMS Careers page', 'ATOMS'], ['JRC Careers', 'JRC'], ['Veo - Operations Careers', 'Veo'], ['Veo - Corporate Careers', 'Veo'], ['Stripe', 'Stripe'], ['Careers', 'Careers'], ['Careerbuilder', 'Careerbuilder'], ['Lush Handmade Cosmetics', 'Lush Handmade Cosmetics']];
    for (const [raw, clean] of cases) expect([raw, cleanCompanyName(raw)]).toEqual([raw, clean]);
    const body = JSON.stringify({ jobs: [{ id: 3, title: 'Data Analyst', location: { name: 'Remote - US' }, first_published: hoursAgo(2), absolute_url: 'https://job-boards.greenhouse.io/rubrik/jobs/3', company_name: 'Rubrik Job Board' }] });
    expect(parseGreenhouse({ ats: 'greenhouse', slug: 'rubrik' }, body, now)[0].company).toBe('Rubrik');
  });

  it('reports a board that no longer exists as null', async () => {
    expect(await readBoard({ ats: 'greenhouse', slug: 'gone' }, async () => { throw new Error('HTTP 404'); }, now)).toBeNull();
    await expect(readBoard({ ats: 'greenhouse', slug: 'busy' }, async () => { throw new Error('HTTP 503'); }, now)).rejects.toThrow('503');
  });
});

describe('board list and snapshot upkeep', () => {
  it('takes board names from job board addresses', () => {
    expect(boardFromUrl('https://jobs.ashbyhq.com/OpenAI/123')).toEqual({ ats: 'ashby', slug: 'openai' });
    expect(boardFromUrl('https://job-boards.greenhouse.io/anthropic/jobs/1')).toEqual({ ats: 'greenhouse', slug: 'anthropic' });
    expect(boardFromUrl('boards.greenhouse.io/stripe')).toEqual({ ats: 'greenhouse', slug: 'stripe' });
    expect(boardFromUrl('https://jobs.lever.co/plaid/uuid')).toEqual({ ats: 'lever', slug: 'plaid' });
    expect(boardFromUrl('https://boards.greenhouse.io/embed/job_board?for=x')).toBeNull();
    expect(boardFromUrl('https://example.com/jobs/1')).toBeNull();
  });

  it('merges boards without losing names', () => {
    const merged = mergeBoards([{ ats: 'ashby', slug: 'acme' }], [{ ats: 'ashby', slug: 'ACME', company: 'Acme' }, { ats: 'lever', slug: 'plaid' }]);
    expect(merged).toEqual([{ ats: 'ashby', slug: 'acme', company: 'Acme' }, { ats: 'lever', slug: 'plaid' }]);
  });

  it('keeps first-seen times, holds roles of silent boards and drops old ones', () => {
    const r = (id: string, board: string, posted: string, seen = now): FullTimeRole => ({ id, ats: 'ashby', board, company: 'C', title: 'Data Engineer', family: 'Data', location: 'Remote', remote: true, postedAt: posted, firstSeenAt: seen, url: 'https://x/y', team: null, pay: null });
    const previous = [r('ashby:a:1', 'a', hoursAgo(10), hoursAgo(9)), r('ashby:b:2', 'b', hoursAgo(20)), r('ashby:a:3', 'a', hoursAgo(12)), r('ashby:c:4', 'c', hoursAgo(24 * 8))];
    const merged = mergeRoles(previous, [r('ashby:a:1', 'a', hoursAgo(10))], new Set(['ashby:a']), now, 7);
    expect(merged.map(x => x.id)).toEqual(['ashby:a:1', 'ashby:b:2']);
    expect(merged[0].firstSeenAt).toBe(hoursAgo(9));
  });

  it('applies the same rules to roles kept from the last file', () => {
    const r = (id: string, board: string, title: string, company = 'C'): FullTimeRole => ({ id, ats: 'greenhouse', board, company, title, family: 'Business & Operations', location: 'Remote', remote: true, postedAt: hoursAgo(5), firstSeenAt: hoursAgo(5), url: 'https://x/y', team: null, pay: null });
    const previous = [r('greenhouse:internaljobsatlush:1', 'internaljobsatlush', 'Sales Ambassador', 'Internal Job Board'), r('greenhouse:lush:2', 'lush', 'Part Time Sales Ambassador'), r('greenhouse:rubrik:3', 'rubrik', 'Account Executive', 'Rubrik Job Board')];
    const merged = mergeRoles(previous, [], new Set(), now, 7);
    expect(merged.map(x => [x.id, x.company])).toEqual([['greenhouse:rubrik:3', 'Rubrik']]);
  });
});

describe('one listing per job', () => {
  const r = (id: string, company: string, title: string, location: string, posted: string, remote = false): FullTimeRole => ({ id, ats: 'greenhouse', board: company.toLowerCase(), company, title, family: 'Business & Operations', location, remote, postedAt: posted, firstSeenAt: posted, url: `https://x/${id}`, team: null, pay: null });

  it('keeps different openings with the same title apart, even in the same city', () => {
    const roles = collapseRoles([
      { ...r('lyft-447', 'Lyft', 'Software Engineer', 'San Francisco, CA', hoursAgo(3)), job: 'gh6608926002' },
      { ...r('lyft-450', 'Lyft', 'Software Engineer', 'San Francisco, CA', hoursAgo(2)), job: 'gh6608932002' },
      { ...r('lyft-452', 'Lyft', 'Software Engineer', 'New York, NY', hoursAgo(1)), job: 'gh6608935002' },
    ]);
    expect(roles.map(x => [x.id, x.location])).toEqual([['lyft-452', 'New York, NY'], ['lyft-450', 'San Francisco, CA'], ['lyft-447', 'San Francisco, CA']]);
  });

  it('folds one opening that the board lists in several places', () => {
    const roles = collapseRoles([
      { ...r('a', 'Lyft', 'Accountant, Lease & Fleet', 'San Francisco, CA', hoursAgo(2)), job: 'gh6577413002' },
      { ...r('b', 'Lyft', 'Accountant, Lease & Fleet', 'New York, NY', hoursAgo(1)), job: 'gh6577413002' },
      r('c', 'Lyft', 'Accountant, Lease & Fleet', 'Seattle, WA', hoursAgo(4)),
    ]);
    expect(roles.map(x => [x.id, x.location])).toEqual([['b', 'New York, NY and 1 more place'], ['c', 'Seattle, WA']]);
    expect(roles[0].firstSeenAt).toBe(hoursAgo(2));
  });

  it('folds mass hiring of one title into one role', () => {
    const cities = ['Austin, TX', 'Dallas, TX', 'Houston, TX', 'El Paso, TX', 'Waco, TX', 'Plano, TX', 'Irving, TX'];
    const roles = collapseRoles([
      ...cities.map((c, i) => r(`m${i}`, 'Agency', i % 2 ? 'Insurance Agent - Remote' : 'Work From Home - Insurance Agent', c, hoursAgo(i + 1), i === 3)),
      r('o', 'Agency', 'Office Manager', 'Austin, TX', hoursAgo(9)),
    ]);
    expect(roles.map(x => x.id)).toEqual(['m0', 'o']);
    expect(roles[0].location).toBe('Austin, TX and 6 more places');
    expect(roles[0].remote).toBe(true);
    expect(roles[0].firstSeenAt).toBe(hoursAgo(7));
  });

  it('keeps every role a company posts, with no cap per company', () => {
    const many = Array.from({ length: 45 }, (_, i) => r(`a${i}`, 'Big', `Role ${i}`, 'Remote', hoursAgo(i + 1)));
    expect(collapseRoles([...many, r('b', 'Small', 'Analyst', 'Remote', hoursAgo(99))])).toHaveLength(46);
  });
});

describe('the Full-time tab filters', () => {
  const role = (id: string, h: number, extra: Partial<FullTimeRole> = {}): FullTimeRole => ({ id, ats: 'lever', board: 'b', company: 'Acme', title: 'Data Engineer', family: 'Data', location: 'Austin, TX', remote: false, postedAt: hoursAgo(h), firstSeenAt: now, url: 'https://x', team: null, pay: null, ...extra });
  it('filters by window, type, remote and search words', () => {
    const roles = [role('1', 2), role('2', 30), role('3', 5, { family: 'Software', title: 'Software Engineer', remote: true })];
    const t = Date.parse(now);
    expect(filterRoles(roles, DEFAULT_FILTERS, t).map(r => r.id)).toEqual(['1', '3']);
    expect(filterRoles(roles, { ...DEFAULT_FILTERS, hours: 72 }, t)).toHaveLength(3);
    expect(filterRoles(roles, { ...DEFAULT_FILTERS, families: ['Software'] }, t).map(r => r.id)).toEqual(['3']);
    expect(filterRoles(roles, { ...DEFAULT_FILTERS, remote: true }, t).map(r => r.id)).toEqual(['3']);
    expect(filterRoles(roles, { ...DEFAULT_FILTERS, query: 'data austin' }, t).map(r => r.id)).toEqual(['1']);
  });
  it('filters by place, company and listed pay the way the contract feed does', () => {
    const roles = [role('1', 2), role('2', 3, { company: 'Globex', location: 'New York, NY', pay: '$120k - $150k' }), role('3', 4, { company: 'Initech', location: 'Remote - US' })];
    const t = Date.parse(now);
    expect(filterRoles(roles, { ...DEFAULT_FILTERS, place: 'new york' }, t).map(r => r.id)).toEqual(['2']);
    expect(filterRoles(roles, { ...DEFAULT_FILTERS, place: '  TX ' }, t).map(r => r.id)).toEqual(['1']);
    expect(filterRoles(roles, { ...DEFAULT_FILTERS, companies: ['Acme', 'Initech'] }, t).map(r => r.id)).toEqual(['1', '3']);
    expect(filterRoles(roles, { ...DEFAULT_FILTERS, withPay: true }, t).map(r => r.id)).toEqual(['2']);
  });
  it('sorts by newest or by company name', () => {
    const roles = [role('old', 9, { company: 'Acme' }), role('new', 1, { company: 'Zeta' }), role('mid', 5, { company: 'Beta' })];
    expect(sortRoles(roles, 'newest').map(r => r.id)).toEqual(['new', 'mid', 'old']);
    expect(sortRoles(roles, 'company').map(r => r.company)).toEqual(['Acme', 'Beta', 'Zeta']);
    expect(sortRoles(roles, 'best')).toBe(roles);
  });
  it('says how long ago a role was posted', () => {
    const t = Date.parse(now);
    expect(ago(hoursAgo(0.01), t)).toBe('Just now');
    expect(ago(hoursAgo(1), t)).toBe('1 hour ago');
    expect(ago(hoursAgo(5), t)).toBe('5 hours ago');
    expect(ago(hoursAgo(72), t)).toBe('3 days ago');
  });
});

describe('hot sweeps', () => {
  const boards = [
    { ats: 'greenhouse' as const, slug: 'acme' },
    { ats: 'greenhouse' as const, slug: 'quiet' },
    { ats: 'lever' as const, slug: 'Contracto' },
    { ats: 'ashby' as const, slug: 'newco' },
    { ats: 'ashby' as const, slug: 'idle' },
  ];

  it('reads boards with a matching role, a contract role, or a fresh addition, and nothing else', () => {
    const picked = hotBoards(boards, [{ ats: 'greenhouse', board: 'acme' }], [{ id: 'lever:contracto:abc' }], [{ ats: 'ashby', slug: 'NewCo' }]);
    expect(picked.map(b => b.slug)).toEqual(['acme', 'Contracto', 'newco']);
  });

  it('finds the board of a contract role from its id', () => {
    expect(contractBoardKey({ id: 'greenhouse:Acme:123' })).toBe('greenhouse:acme');
    expect(contractBoardKey({ id: 'odd' })).toBe('odd:');
  });

  it('reads nothing when no board has a role', () => {
    expect(hotBoards(boards, [], [])).toEqual([]);
  });
});
