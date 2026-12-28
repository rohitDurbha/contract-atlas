import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { boardContracts, isBoardContract, type FullTimeBoard } from '../server/fulltime';
import { jobBoardsFeed } from '../server/adapters';

const ashby: FullTimeBoard = { ats: 'ashby', slug: 'acme', company: 'Acme' } as FullTimeBoard;
const greenhouse: FullTimeBoard = { ats: 'greenhouse', slug: 'globex', company: 'Globex' } as FullTimeBoard;

describe('contract roles on company job boards', () => {
  it('reads contract work from the placement field or the title', () => {
    expect(isBoardContract('Data Engineer', 'Contract')).toBe(true);
    expect(isBoardContract('Data Engineer', 'Temporary')).toBe(true);
    expect(isBoardContract('Data Engineer', 'FullTime')).toBe(false);
    expect(isBoardContract('Data Engineer (Contract)', null)).toBe(true);
    expect(isBoardContract('Contract - Python Developer', null)).toBe(true);
    expect(isBoardContract('Contracts Manager', null)).toBe(false);
    expect(isBoardContract('Software Engineer, Contract Lifecycle', null)).toBe(false);
  });

  it('keeps technical US or remote contract roles and leaves the rest on the board', () => {
    const body = JSON.stringify({ jobs: [
      { id: 1, title: 'Data Engineer', location: 'Austin, TX', employmentType: 'Contract', jobUrl: 'https://jobs.ashbyhq.com/acme/1', publishedAt: '2026-12-20T00:00:00Z' },
      { id: 2, title: 'Data Engineer', location: 'Austin, TX', employmentType: 'FullTime', jobUrl: 'https://jobs.ashbyhq.com/acme/2' },
      { id: 3, title: 'Talent Coordinator', location: 'Austin, TX', employmentType: 'Contract', jobUrl: 'https://jobs.ashbyhq.com/acme/3' },
      { id: 4, title: 'Machine Learning Engineer', location: 'Berlin, Germany', employmentType: 'Contract', jobUrl: 'https://jobs.ashbyhq.com/acme/4' },
      { id: 5, title: 'Python Developer', location: 'Anywhere', isRemote: true, employmentType: 'Contract', jobUrl: 'https://jobs.ashbyhq.com/acme/5' },
    ] });
    const roles = boardContracts(ashby, body);
    expect(roles.map(r => r.id)).toEqual(['ashby:acme:1', 'ashby:acme:5']);
    expect(roles[0]).toMatchObject({ company: 'Acme', employmentType: 'Contract', postedAt: '2026-12-20T00:00:00.000Z' });
  });

  it('uses the title on Greenhouse, which has no placement field', () => {
    const body = JSON.stringify({ jobs: [
      { id: 9, title: 'Analytics Engineer (Contract)', location: { name: 'Remote - US' }, absolute_url: 'https://job-boards.greenhouse.io/globex/jobs/9', first_published: '2026-12-21T00:00:00Z' },
      { id: 10, title: 'Analytics Engineer', location: { name: 'Remote - US' }, absolute_url: 'https://job-boards.greenhouse.io/globex/jobs/10' },
    ] });
    expect(boardContracts(greenhouse, body).map(r => r.title)).toEqual(['Analytics Engineer (Contract)']);
  });

  it('turns the saved board roles into contract feed jobs under each company', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'boards-'));
    const file = join(dir, 'roles.json');
    const now = '2026-12-27T20:00:00.000Z';
    await writeFile(file, JSON.stringify({ updatedAt: '2026-12-27T18:00:00.000Z', boardsAnswered: 120, roles: [
      { id: 'ashby:acme:1', ats: 'ashby', company: 'Acme', title: 'Data Engineer', location: 'Austin, TX', country: 'US', remote: false, employmentType: 'Contract', postedAt: '2026-12-20T00:00:00.000Z', url: 'https://jobs.ashbyhq.com/acme/1', description: 'Build pipelines.', pay: '$70 - $90 per hour' },
    ] }));
    const source = { id: 'company-job-boards', company: 'Company job boards', provider: 'Job boards', url: 'https://example.com', country: 'US' } as never;
    const result = await jobBoardsFeed(source, now, file);
    expect(result.complete).toBe(true);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({ company: 'Acme', title: 'Data Engineer', applyUrl: 'https://jobs.ashbyhq.com/acme/1' });
    expect(result.message).toContain('120');
  });
});
