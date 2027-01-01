import { describe, expect, it } from 'vitest';
import { boardFromUrl } from '../server/fulltime';
import { boardsInText } from '../scripts/fulltime-discover';
import { boardCompany, readRipplingAll, ripplingDetail, ripplingSlug, type RoleFacts } from '../server/rippling';
import type { KnownRole } from '../server/workday';

const now = '2027-01-01T19:00:00.000Z';
const API = 'https://api.rippling.com/platform/api/ats/v1/board/acme/jobs';

interface FakeRole { uuid: string; name: string; place?: string; created?: string; type?: string }
// A small Rippling board. The list has no dates, and each role's own page does.
function fakeBoard(roles: FakeRole[]) {
  const calls: string[] = [];
  const get = async (url: string): Promise<string> => {
    calls.push(url);
    if (url === API) return JSON.stringify(roles.map(r => ({ uuid: r.uuid, name: r.name, department: { label: 'Engineering' }, url: `https://ats.rippling.com/acme/jobs/${r.uuid}`, workLocation: { label: r.place ?? 'Denver, CO' } })));
    const role = roles.find(r => url === `${API}/${r.uuid}`);
    if (!role) throw new Error('HTTP 404');
    return JSON.stringify({ uuid: role.uuid, name: role.name, createdOn: role.created ?? '2026-12-31T09:00:00.000-08:00', employmentType: { label: role.type ?? 'SALARIED_FT', id: role.type === 'CONTRACTOR' ? 'Contractor' : 'Salaried, full-time' }, workLocations: [role.place ?? 'Denver, CO'], description: { company: '<p>About Acme.</p>', role: `<p>The ${role.name} role.</p>` }, board: { title: 'Acme Rockets' } });
  };
  return { get, calls };
}

describe('Rippling links', () => {
  it('finds the board in the links people and Common Crawl have', () => {
    expect(ripplingSlug('https://ats.rippling.com/boom-supersonic/jobs')).toBe('boom-supersonic');
    expect(ripplingSlug('https://ats.rippling.com/en-GB/acme/jobs/1234')).toBe('acme');
    expect(ripplingSlug('https://api.rippling.com/platform/api/ats/v1/board/acme/jobs')).toBe('acme');
    expect(ripplingSlug('https://ats.rippling.com/internal/x')).toBeNull();
    expect(ripplingSlug('https://rippling.com/careers')).toBeNull();
    expect(boardFromUrl('https://ats.rippling.com/Acme/jobs')).toEqual({ ats: 'rippling', slug: 'acme' });
  });

  it('takes board names from a public job list', () => {
    const text = JSON.stringify([{ url: 'https://ats.rippling.com/acme/jobs/1?src=list' }, { url: 'https://jobs.ashbyhq.com/Beta/123' }, { url: 'https://job-boards.greenhouse.io/gamma/jobs/9' }, { url: 'https://example.com/careers' }]);
    expect(boardsInText(text)).toEqual([{ ats: 'rippling', slug: 'acme' }, { ats: 'ashby', slug: 'beta' }, { ats: 'greenhouse', slug: 'gamma' }]);
  });

  it('names the company from the board title, or the legal name behind a slogan', () => {
    expect(boardCompany('Careers at Aalyria', 'Aalyria Technologies, Inc.')).toBe('Aalyria');
    expect(boardCompany('D-Wave Quantum Careers', '')).toBe('D-Wave Quantum');
    expect(boardCompany('Work at Chess.com!', '')).toBe('Chess.com');
    expect(boardCompany('Current openings at Guru Technologies, Inc.', '')).toBe('Guru Technologies');
    expect(boardCompany('Come Grow With Us!', 'Inter Technologies, LLC')).toBe('Inter Technologies');
    expect(boardCompany('Come work with us.', '650 Industries, Inc. ("Expo")')).toBe('Expo');
    expect(boardCompany('Current Job', '')).toBeNull();
  });

  it('reads one role page for its date, type and company', async () => {
    const d = await ripplingDetail('acme', 'u1', fakeBoard([{ uuid: 'u1', name: 'Data Analyst' }]).get);
    expect(d).toMatchObject({ at: '2026-12-31T17:00:00.000Z', type: 'Salaried, full-time', company: 'Acme Rockets', location: 'Denver, CO' });
    expect(d?.description).toContain('The Data Analyst role');
    expect(await ripplingDetail('acme', 'gone', fakeBoard([]).get)).toBeNull();
  });
});

describe('Rippling roles for both feeds', () => {
  const board = { ats: 'rippling' as const, slug: 'acme' };
  const roles: FakeRole[] = [
    { uuid: 'u1', name: 'Software Engineer' },
    { uuid: 'u2', name: 'Data Analyst', created: '2026-11-01T10:00:00Z' },
    { uuid: 'u3', name: 'Senior Software Engineer' },
    { uuid: 'u4', name: 'Office Coordinator' },
    { uuid: 'u5', name: 'Backend Engineer', type: 'CONTRACTOR' },
    { uuid: 'u6', name: 'Machine Learning Engineer', place: 'Berlin, Germany' },
    { uuid: 'u7', name: 'Software Engineering Intern', type: 'TEMPORARY' },
  ];

  it('asks about fitting roles once and keeps what they said', async () => {
    const site = fakeBoard(roles);
    const facts = new Map<string, RoleFacts>();
    const both = (await readRipplingAll(board, site.get, now, new Map(), facts, { pauseMs: 0 }))!;
    expect(both.fullTime.map(r => r.title).sort()).toEqual(['Office Coordinator', 'Software Engineer']);
    expect(both.fullTime.find(r => r.title === 'Software Engineer')).toMatchObject({ id: 'rippling:acme:u1', company: 'Acme Rockets', postedAt: '2026-12-31T17:00:00.000Z', family: 'Software', url: 'https://ats.rippling.com/acme/jobs/u1' });
    expect(both.contracts.map(r => `${r.title} ${r.employmentType}`)).toEqual(['Backend Engineer Contractor']);
    expect(both.contracts[0].description).toContain('The Backend Engineer role');
    expect(both.company).toBe('Acme Rockets');
    expect(both.listed).toHaveLength(7);
    // Only the Berlin role was left out of the asking.
    expect(site.calls.filter(u => u !== API).map(u => u.split('/').pop()).sort()).toEqual(['u1', 'u2', 'u3', 'u4', 'u5', 'u7']);
    expect(facts.get('rippling:acme:u2')).toEqual({ at: '2026-11-01T10:00:00.000Z', type: 'Salaried, full-time' });

    // The next run asks about nothing, and the old role stays out.
    const again = fakeBoard(roles);
    const next = (await readRipplingAll(board, again.get, now, new Map(), facts, { pauseMs: 0 }))!;
    expect(again.calls).toEqual([API]);
    expect(next.fullTime.map(r => r.title).sort()).toEqual(['Office Coordinator', 'Software Engineer']);
  });

  it('keeps the date a role was first given', async () => {
    const site = fakeBoard(roles);
    const known = new Map<string, KnownRole>([['rippling:acme:u1', { postedAt: '2026-12-30T01:00:00.000Z', location: 'Denver, CO', remote: false, url: 'https://ats.rippling.com/acme/jobs/u1' }]]);
    const facts = new Map<string, RoleFacts>([['rippling:acme:u2', { at: null, type: null }], ['rippling:acme:u3', { at: null, type: null }], ['rippling:acme:u4', { at: null, type: null }], ['rippling:acme:u5', { at: null, type: 'Contractor' }], ['rippling:acme:u7', { at: null, type: 'Temporary' }]]);
    const both = (await readRipplingAll(board, site.get, now, known, facts, { pauseMs: 0 }))!;
    expect(both.fullTime[0].postedAt).toBe('2026-12-30T01:00:00.000Z');
    expect(site.calls).toEqual([API]);
    // A contract role with no description kept needs its page, which a later run reads.
    expect(both.contracts).toHaveLength(0);
  });

  it('shares a cap on role pages across boards', async () => {
    const site = fakeBoard(roles);
    const shared = { left: 2 };
    await readRipplingAll(board, site.get, now, new Map(), new Map(), { pauseMs: 0, shared });
    expect(site.calls.filter(u => u !== API)).toHaveLength(2);
    expect(shared.left).toBe(0);
  });

  it('reports a board that is gone', async () => {
    const get = async () => { throw new Error('HTTP 404'); };
    expect(await readRipplingAll(board, get, now, new Map(), new Map(), { pauseMs: 0 })).toBeNull();
  });
});
