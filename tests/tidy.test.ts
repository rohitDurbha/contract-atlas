import { describe, it, expect } from 'vitest';
import { openSQLite } from '../server/sqlite';
import { ensureDB, jobFeed, jobStatement } from '../server/db';
import { makeJob } from '../server/normalize';
import { SOURCES } from '../server/sources';
import { tidyStoredJobs } from '../server/tidy';

describe('roles saved by an earlier refresh', () => {
  it('get the current pay and country rules once, and nothing else changes', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      await ensureDB(db);
      await db.exec('DELETE FROM jobs'); // the built in seed roles
      const now = new Date().toISOString();
      const job = (id: string) => makeJob(SOURCES[0], { sourceJobId: id, title: `Software Engineer ${id}`, applyUrl: `https://example.com/${id}`, postedAt: now, location: 'Boston, MA', payMin: 60, payPeriod: 'hour', currency: 'USD' }, now)!;
      // Saved the way refreshes wrote them before the rules existed.
      await jobStatement(db, { ...job('typo'), payMin: 700, country: 'Not specified' }).run();
      await jobStatement(db, { ...job('weekly'), payMin: 20, payMax: 27.5, payPeriod: 'weekly', country: 'United States' }).run();
      await jobStatement(db, job('clean')).run();
      await jobStatement(db, { ...job('offshore'), title: 'Cognos Developer - INTL India', payMin: 11, location: 'Orlando, FL', country: 'US' }).run();
      expect(await tidyStoredJobs(db)).toBe(3);
      expect(await tidyStoredJobs(db)).toBe(0);
      const feed = await jobFeed(db, new URLSearchParams('country=US'));
      expect(Object.fromEntries(feed.jobs.map(j => [j.sourceJobId, [j.payMin, j.payMax, j.payPeriod, j.lastSeenAt]]))).toEqual({
        typo: [null, null, null, now], weekly: [20, 27.5, 'hour', now], clean: [60, null, 'hour', now],
      });
      const india = await jobFeed(db, new URLSearchParams('country=IN'));
      expect(india.jobs.map(j => [j.sourceJobId, j.country, j.location])).toEqual([['offshore', 'IN', 'India']]);
      const fresh = makeJob(SOURCES[0], { sourceJobId: 'new', title: 'SSRS Developer - INTL Brazil', applyUrl: 'https://example.com/new', location: 'Phoenix, AZ' }, now)!;
      expect([fresh.location, fresh.country]).toEqual(['Brazil', 'BR']);
      const search = await jobFeed(db, new URLSearchParams('location=India'));
      expect(search.jobs.map(j => j.sourceJobId)).toEqual(['offshore']);
      expect((await jobFeed(db, new URLSearchParams('location=Orlando'))).jobs).toEqual([]);
    } finally { close(); }
  });
  it('move a posting date in the future back to the first sighting, and keep a date a repost moved forward', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      await ensureDB(db);
      await db.exec('DELETE FROM jobs');
      const seen = new Date(Date.now() - 5 * 86_400_000).toISOString();
      const later = new Date(Date.now() + 19 * 86_400_000).toISOString();
      const base = makeJob(SOURCES[0], { sourceJobId: 'opens-later', title: 'Data Engineer', applyUrl: 'https://example.com/opens-later', location: 'Boston, MA' }, seen)!;
      // Saved the way refreshes wrote it before the rule existed.
      await jobStatement(db, { ...base, postedAt: later }).run();
      // A board that reposts moves the date past the first sighting, which is kept.
      const bumped = new Date(Date.now() - 86_400_000).toISOString();
      const repost = makeJob(SOURCES[0], { sourceJobId: 'reposted', title: 'Data Analyst', applyUrl: 'https://example.com/reposted', location: 'Boston, MA', postedAt: bumped }, seen)!;
      await jobStatement(db, repost).run();
      expect((await jobFeed(db, new URLSearchParams())).jobs.map(j => j.sourceJobId)).toEqual(['reposted']);
      expect(await tidyStoredJobs(db)).toBe(1);
      expect(await tidyStoredJobs(db)).toBe(0);
      const feed = await jobFeed(db, new URLSearchParams());
      expect(feed.jobs.map(j => [j.sourceJobId, j.postedAt])).toEqual([['reposted', bumped], ['opens-later', seen]]);
      const row = await db.prepare("SELECT posted_at,data FROM jobs WHERE id=?").bind(base.id).first<any>();
      expect([row.posted_at, JSON.parse(row.data).postedAt]).toEqual([seen, seen]);
    } finally { close(); }
  });
});
