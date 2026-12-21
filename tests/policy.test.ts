import { describe, it, expect } from 'vitest';
import { openSQLite } from '../server/sqlite';
import { ensureDB, feedScopeSql, jobStatement } from '../server/db';
import { makeJob } from '../server/normalize';
import { isPermanentRole } from '../server/policy';
import { SOURCES } from '../server/sources';

const PERMANENT = ['Perm', 'Permanent', 'Direct Hire', 'Direct Placement', 'Full-Time', 'Permanent Placement', 'Permanent/Direct Hire', 'Full-Time, Permanent', 'Permanent | Full Time'];
const CONTRACT = ['Contract', 'Contract To Perm', 'Contract, perm possible', 'Right to Hire', 'Contract to Hire', 'Full Time/Contract', 'Fixed-term contract', 'Not specified'];

describe('contract-only feed policy', () => {
  it('drops permanent labels, also when a board joins several, and keeps contract ones', () => {
    expect(PERMANENT.filter(label => !isPermanentRole(label))).toEqual([]);
    expect([...CONTRACT, '', null, undefined].filter(isPermanentRole)).toEqual([]);
  });

  it('applies the same rule in the feed query and leaves out data centre facility roles', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      await ensureDB(db);
      await db.prepare('DELETE FROM jobs').run();
      const now = new Date('2026-12-01T00:00:00Z');
      const posted = '2026-11-28T00:00:00.000Z';
      const put = async (id: string, title: string, employmentType: string) => {
        const job = makeJob(SOURCES[0], { sourceJobId: id, title, employmentType, applyUrl: `https://example.com/${id}`, postedAt: posted }, posted)!;
        await jobStatement(db, job).run();
      };
      for (const [i, label] of [...PERMANENT, ...CONTRACT].entries()) await put(`label-${i}`, `Data Engineer ${i}`, label);
      await put('centre', 'Data Centre Facilities Advisor', 'Contract');
      await put('datacentre', 'Datacentre Technician, Data Cabling', 'Contract');
      const rows = (await db.prepare(`SELECT data FROM jobs WHERE ${feedScopeSql('', now)} ORDER BY rowid`).all<{ data: string }>()).results;
      expect(rows.map(r => JSON.parse(r.data).employmentType)).toEqual(CONTRACT);
    } finally { close(); }
  });
});
