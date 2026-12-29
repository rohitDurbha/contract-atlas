import { describe, it, expect } from 'vitest';
import { EMPTY_FILTERS, roleTime, searchJobs, sortJobs, family, filterJobs, fuzzy, inSegment, payLabel, relative, type StartupCompany, type StartupJob } from '../src/startup/data';

const company = (id: string, extra: Partial<StartupCompany> = {}): StartupCompany => ({
  id, name: id[0].toUpperCase() + id.slice(1), focus: 'AI agents', location: 'SF', ats: 'ashby', board: id, boardUrl: null,
  status: 'ok', message: null, roleCount: 1, remoteCount: 0, checkedAt: null, ...extra,
});
const job = (id: string, companyId: string, extra: Partial<StartupJob> = {}): StartupJob => ({
  id, companyId, title: 'Software Engineer', team: null, location: 'San Francisco', remote: false, employmentType: 'Full Time',
  postedAt: '2026-11-20T00:00:00Z', firstSeenAt: '2026-11-20T00:00:00Z', url: 'https://example.com', payMin: null, payMax: null,
  currency: null, payInterval: null, ...extra,
});

describe('StartupAtlas view helpers', () => {
  const companies = new Map([
    ['omni', company('omni', { fastestRank: 27 })],
    ['ramp', company('ramp', { tier: '250+' })],
    ['hone', company('hone', { tier: '1-10' })],
  ]);
  const jobs = [
    job('1', 'omni', { title: 'Account Executive', remote: true }),
    job('2', 'ramp', { title: 'Senior Backend Engineer', payMin: 180000, payMax: 240000, currency: 'USD', payInterval: 'year' }),
    job('3', 'hone', { title: 'Research Scientist', team: 'Research' }),
  ];

  it('puts companies in the right size group', () => {
    expect(inSegment(companies.get('omni')!, 'fastest')).toBe(true);
    expect(inSegment(companies.get('ramp')!, 'large')).toBe(true);
    expect(inSegment(companies.get('hone')!, 'early')).toBe(true);
    expect(inSegment(companies.get('hone')!, 'growth')).toBe(false);
  });

  it('reads a role family from the title before the team', () => {
    expect(family({ title: 'Account Executive', team: 'Engineering' })).toBe('Sales');
    expect(family({ title: 'Member of Technical Staff', team: 'Research' })).toBe('Research');
    expect(family({ title: 'Chief Vibes Officer', team: null })).toBe('Other');
  });

  it('combines every filter', () => {
    const ANY = { ...EMPTY_FILTERS, hours: 0 };
    expect(filterJobs(jobs, companies, ANY).map(j => j.id).sort()).toEqual(['1', '2', '3']);
    expect(filterJobs(jobs, companies, { ...ANY, remote: true }).map(j => j.id)).toEqual(['1']);
    expect(filterJobs(jobs, companies, { ...ANY, withPay: true }).map(j => j.id)).toEqual(['2']);
    expect(filterJobs(jobs, companies, { ...ANY, family: 'Research' }).map(j => j.id)).toEqual(['3']);
    expect(filterJobs(jobs, companies, { ...ANY, query: 'ramp backend' }).map(j => j.id)).toEqual(['2']);
    expect(filterJobs(jobs, companies, { ...ANY, segment: 'fastest' }).map(j => j.id)).toEqual(['1']);
    expect(filterJobs(jobs, companies, { ...ANY, companies: ['hone'] }).map(j => j.id)).toEqual(['3']);
    expect(filterJobs(jobs, companies, { ...ANY, companies: ['hone', 'omni'] }).map(j => j.id).sort()).toEqual(['1', '3']);
  });

  it('matches a place inside the role location', () => {
    const ANY = { ...EMPTY_FILTERS, hours: 0 };
    const placed = [job('a', 'omni', { location: 'New York, NY' }), job('b', 'ramp', { location: 'San Francisco, CA' })];
    expect(filterJobs(placed, companies, { ...ANY, place: 'new york' }).map(j => j.id)).toEqual(['a']);
    expect(filterJobs(placed, companies, { ...ANY, place: '' }).map(j => j.id).sort()).toEqual(['a', 'b']);
  });

  it('sorts by newest or by company name', () => {
    const list = [job('r', 'ramp', { postedAt: '2026-11-18T00:00:00Z' }), job('o', 'omni', { postedAt: '2026-11-21T00:00:00Z' }), job('h', 'hone', { postedAt: '2026-11-19T00:00:00Z' })];
    expect(sortJobs(list, 'newest', companies).map(j => j.id)).toEqual(['o', 'h', 'r']);
    expect(sortJobs(list, 'company', companies).map(j => j.id)).toEqual(['h', 'o', 'r']);
  });

  it('formats pay and age compactly', () => {
    expect(payLabel(jobs[1])).toBe('$180k–240k/yr');
    expect(payLabel({ payMin: 55, payMax: null, currency: 'EUR', payInterval: 'hour' })).toBe('€55/hr');
    expect(payLabel({ payMin: 39.25, payMax: 52.5, currency: 'USD', payInterval: 'hour' })).toBe('$39.25–52.50/hr');
    expect(payLabel(jobs[0])).toBe('—');
    const now = Date.parse('2026-11-23T00:00:00Z');
    expect(relative('2026-11-20T00:00:00Z', now)).toBe('3d');
    expect(relative('2026-11-22T21:00:00Z', now)).toBe('3h');
    expect(relative(null, now)).toBe('—');
  });

  it('ranks fuzzy matches by word starts and runs', () => {
    expect(fuzzy('Factory', 'fact')).toBeGreaterThan(fuzzy('Fractile', 'fact'));
    expect(fuzzy('Baseten', 'xyz')).toBe(-1);
  });
});

describe('posted within', () => {
  const companies = new Map<string, StartupCompany>([['a', { id: 'a', name: 'A', focus: '', location: '', ats: 'ashby', board: 'a', boardUrl: null, status: 'ok', message: null, roleCount: 3, remoteCount: 0, checkedAt: null }]]);
  const now = Date.parse('2026-12-28T12:00:00Z');
  const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
  const role = (id: string, posted: string | null, seen: string): StartupJob => ({ id, companyId: 'a', title: `Role ${id}`, team: null, location: 'SF', remote: false, employmentType: null, postedAt: posted, firstSeenAt: seen, url: '#', payMin: null, payMax: null, currency: null, payInterval: null });
  const jobs = [role('old', at(200), at(200)), role('seen', null, at(5)), role('day', at(30), at(30)), role('fresh', at(2), at(40))];
  it('keeps roles from the window, newest first, by posting date or first sighting', () => {
    expect(searchJobs(jobs, companies, { ...EMPTY_FILTERS }, now).jobs.map(j => j.id)).toEqual(['fresh', 'seen']);
    expect(searchJobs(jobs, companies, { ...EMPTY_FILTERS, hours: 72 }, now).jobs.map(j => j.id)).toEqual(['fresh', 'seen', 'day']);
    expect(searchJobs(jobs, companies, { ...EMPTY_FILTERS, hours: 0 }, now).jobs.map(j => j.id)).toEqual(['fresh', 'seen', 'day', 'old']);
    expect(roleTime(jobs[1])).toBe(jobs[1].firstSeenAt);
  });
});
