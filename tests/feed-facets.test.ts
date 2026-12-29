import { describe, it, expect } from 'vitest';
import { openSQLite } from '../server/sqlite';
import { ensureDB, jobFeed, jobStatement } from '../server/db';
import { makeJob } from '../server/normalize';
import { SOURCES } from '../server/sources';

// The number beside a company in the Company filter is what ticking it gives,
// so the counts follow every other filter and only ignore the company pick.
describe('contract feed company counts', () => {
  const now = new Date();
  const role = (source: number, id: string, extra: object = {}) => makeJob(SOURCES[source], {
    sourceJobId: id, title: `Software Engineer ${id}`, applyUrl: `https://example.com/jobs/${source}-${id}`,
    postedAt: new Date(now.getTime() - 86_400_000).toISOString(), ...extra,
  }, now.toISOString())!;
  const a = SOURCES[0].company, b = SOURCES[1].company;

  async function withFeed(check: (feed: (q: string) => ReturnType<typeof jobFeed>) => Promise<void>) {
    const { db, close } = openSQLite(':memory:');
    try {
      await ensureDB(db);
      await db.exec('DELETE FROM jobs'); // the built in seed roles
      for (const job of [
        role(0, 'a1', { payMin: 80, payMax: 90, payPeriod: 'hour', currency: 'USD' }), role(0, 'a2'), role(0, 'a3'),
        role(1, 'b1', { payMin: 70, payMax: 75, payPeriod: 'hour', currency: 'USD' }), role(1, 'b2', { payMin: 60, payPeriod: 'hour', currency: 'USD' }),
      ]) await jobStatement(db, job).run();
      await check(q => jobFeed(db, new URLSearchParams(q)));
    } finally { close(); }
  }
  const counts = (feed: Awaited<ReturnType<typeof jobFeed>>) => Object.fromEntries(feed.facets.companies.map(c => [c.name, c.count]));

  it('lists companies with the most matching roles first', async () => {
    await withFeed(async feed => {
      const all = await feed('');
      expect(all.facets.companies.map(c => c.name)).toEqual([a, b]);
      expect(counts(all)).toEqual({ [a]: 3, [b]: 2 });
    });
  });

  it('follows the other filters but not the company pick', async () => {
    await withFeed(async feed => {
      expect(counts(await feed('pay=yes'))).toEqual({ [b]: 2, [a]: 1 });
      const picked = await feed(`pay=yes&company=${encodeURIComponent(a)}`);
      expect(picked.total).toBe(1);
      expect(counts(picked)).toEqual({ [b]: 2, [a]: 1 });
    });
  });

  it('counts a keyword search the same way it ranks it', async () => {
    await withFeed(async feed => {
      const picked = await feed(`q=a2&company=${encodeURIComponent(b)}`);
      expect(picked.total).toBe(0);
      expect(counts(picked)).toEqual({ [a]: 1 });
    });
  });
});
