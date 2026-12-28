import { describe, it, expect } from 'vitest';
import { parseQuery, rank, scoreFields, sqlTerms, wordPattern } from '../server/relevance';
import { searchJobs, EMPTY_FILTERS, type StartupCompany, type StartupJob } from '../src/startup/data';
import { searchRoles, DEFAULT_FILTERS, type FullTimeRole } from '../src/fulltime/data';

const fields = (title: string, extra: { team?: string; company?: string; place?: string; focus?: string } = {}) => [
  { text: title, weight: 10 }, { text: extra.team, weight: 4 }, { text: extra.company, weight: 3 }, { text: extra.place, weight: 3 }, { text: extra.focus, weight: 1 },
];

describe('matching whole words', () => {
  it('finds a short word only as itself', () => {
    expect(wordPattern('ai').test('AI/ML Engineer')).toBe(true);
    expect(wordPattern('ai').test('Senior AI Engineer')).toBe(true);
    expect(wordPattern('ai').test('Maintenance Technician')).toBe(false);
    expect(wordPattern('pm').test('Sales Development Rep, PMG')).toBe(false);
  });

  it('lets a longer word take a common ending', () => {
    expect(wordPattern('engineer').test('Engineering Manager')).toBe(true);
    expect(wordPattern('analyst').test('Data Analysts')).toBe(true);
    expect(wordPattern('data').test('Database Administrator')).toBe(false);
  });

  it('keeps languages that end in symbols', () => {
    expect(wordPattern('c++').test('Software Engineer (C++/Python)')).toBe(true);
    expect(wordPattern('c#').test('.NET C# Developer')).toBe(true);
  });
});

describe('reading a query', () => {
  it('keeps known phrases together and drops filler words', () => {
    expect(parseQuery('machine learning jobs in new york').concepts.map(c => c.word)).toEqual(['machine learning', 'new york']);
  });

  it('treats common names for a role as the same word', () => {
    const q = parseQuery('ml');
    expect(scoreFields(q, fields('Machine Learning Engineer')).matched).toBe(1);
    expect(scoreFields(parseQuery('swe'), fields('Software Engineer II')).matched).toBe(1);
    expect(scoreFields(parseQuery('engineering'), fields('Platform Engineer')).matched).toBe(1);
  });

  it('gives the SQL prefilter every form of every word', () => {
    const terms = sqlTerms('ai remote');
    expect(terms[0]).toContain('machine learning');
    expect(terms[1]).toContain('remote');
  });
});

describe('ranking', () => {
  const items = [
    { id: 'title', f: fields('Senior AI Engineer', { company: 'Ramp' }) },
    { id: 'team', f: fields('Software Engineer', { team: 'AI Platform', company: 'Ramp' }) },
    { id: 'focus', f: fields('Account Executive', { company: 'Harvey', focus: 'AI for law firms' }) },
    { id: 'maintain', f: fields('Maintenance Lead', { company: 'Plant' }) },
  ];

  it('puts title matches first and drops roles that only mention the word in a company description', () => {
    const { results } = rank(items, 'ai', i => i.f);
    expect(results.map(r => r.item.id)).toEqual(['title', 'team']);
  });

  it('still lists roles by company description when nothing else carries the word', () => {
    const { results } = rank(items, 'law', i => i.f);
    expect(results.map(r => r.item.id)).toEqual(['focus']);
  });

  it('needs every word, and falls back to the closest roles when none has them all', () => {
    expect(rank(items, 'ai engineer', i => i.f).results.map(r => r.item.id)).toEqual(['title', 'team']);
    const loose = rank(items, 'ai zebra', i => i.f);
    expect(loose.partial).toBe(true);
    expect(loose.results[0].item.id).toBe('title');
    expect(rank(items, 'zebra', i => i.f)).toEqual({ results: [], partial: false });
  });
});

describe('the Startups and Full-time searches', () => {
  const company = (id: string, focus: string): StartupCompany => ({ id, name: id, focus, location: 'SF', ats: 'ashby', board: id, boardUrl: null, status: 'ok', message: null, roleCount: 1, remoteCount: 0, checkedAt: null });
  const job = (id: string, companyId: string, title: string): StartupJob => ({ id, companyId, title, team: null, location: 'San Francisco', remote: false, employmentType: null, postedAt: null, firstSeenAt: '2026-12-01T00:00:00Z', url: '#', payMin: null, payMax: null, currency: null, payInterval: null });
  it('lists AI roles for "ai", not every role at an AI company', () => {
    const companies = new Map([['harvey', company('harvey', 'AI for law')], ['ramp', company('ramp', 'Finance')]]);
    const jobs = [job('1', 'harvey', 'Account Executive'), job('2', 'ramp', 'Applied AI Engineer'), job('3', 'ramp', 'Maintenance Lead')];
    expect(searchJobs(jobs, companies, { ...EMPTY_FILTERS, hours: 0, query: 'ai' }).jobs.map(j => j.id)).toEqual(['2']);
  });

  it('ranks full-time roles by the title first', () => {
    const now = Date.parse('2026-12-27T12:00:00Z');
    const role = (id: string, title: string, company: string): FullTimeRole => ({ id, title, company, location: 'Remote', remote: true, team: null, family: 'Data', postedAt: '2026-12-27T08:00:00Z' } as unknown as FullTimeRole);
    const roles = [role('a', 'Account Manager', 'DataCo'), role('b', 'Data Scientist', 'Acme'), role('c', 'Senior Data Engineer', 'Beta')];
    expect(searchRoles(roles, { ...DEFAULT_FILTERS, query: 'data' }, now).roles.map(r => r.id)).toEqual(['b', 'c']);
  });
});
