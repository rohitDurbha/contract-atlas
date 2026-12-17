import { describe, it, expect } from 'vitest';
import { openSQLite } from '../server/sqlite';
import { ensureDB, jobFeed, jobStatement } from '../server/db';
import { enrichmentInput, inputHash, pendingEnrichment } from '../server/enrichment';
import { makeJob } from '../server/normalize';
import { payPeriodName, payTerms } from '../server/pay-terms';
import { SOURCES } from '../server/sources';
import { ensureStartupTables, saveRoles } from '../server/startups/collect';
import type { StartupRole } from '../server/startups/boards';
import { payText } from '../src/payLabel';

describe('pay terms', () => {
  it('gives every provider spelling of a period one name', () => {
    expect(['hourly', 'Per Hour', 'HR', 'annually', 'YEAR', 'weekly', 'per month', 'daily'].map(payPeriodName))
      .toEqual(['hour', 'hour', 'hour', 'year', 'year', 'week', 'month', 'day']);
    expect([null, '', 'fixed fee'].map(payPeriodName)).toEqual([null, null, null]);
  });

  it('reads hourly rates that a source labels weekly or yearly', () => {
    // Applied Materials, J&J and Base list these rates under the wrong period.
    expect(payTerms(20, 27.5, 'weekly', 'USD')).toEqual({ min: 20, max: 27.5, period: 'hour' });
    expect(payTerms(58.32, 79.9, 'week', 'USD')).toEqual({ min: 58.32, max: 79.9, period: 'hour' });
    expect(payTerms(23, 25, 'year', 'USD')).toEqual({ min: 23, max: 25, period: 'hour' });
  });

  it('reads a salary labelled hourly as yearly and drops a rate nobody could be paid', () => {
    expect(payTerms(142_857, null, 'hour', 'USD')).toEqual({ min: 142_857, max: null, period: 'year' });
    expect(payTerms(702, null, 'hour', 'USD')).toEqual({ min: null, max: null, period: null });
    // 150 a year could be a rate or a salary in thousands, so neither is claimed.
    expect(payTerms(150, 180, 'year', 'USD')).toEqual({ min: null, max: null, period: null });
  });

  it('leaves believable pay alone, and other currencies whose scale differs', () => {
    expect(payTerms(146, 160, 'hourly', 'USD')).toEqual({ min: 146, max: 160, period: 'hour' });
    expect(payTerms(1500, 2000, 'week', 'USD')).toEqual({ min: 1500, max: 2000, period: 'week' });
    expect(payTerms(150, null, 'day', 'GBP')).toEqual({ min: 150, max: null, period: 'day' });
    expect(payTerms(900, 1200, 'hour', 'INR')).toEqual({ min: 900, max: 1200, period: 'hour' });
    expect(payTerms(10_000, 11_000, null, 'USD')).toEqual({ min: 10_000, max: 11_000, period: null });
  });

  it('drops a placeholder minimum far below the top of the range', () => {
    expect(payTerms(1, 100_000, 'year', 'USD')).toEqual({ min: null, max: 100_000, period: 'year' });
    expect(payTerms(250, 250_000, 'year', 'USD')).toEqual({ min: null, max: 250_000, period: 'year' });
  });
});

describe('pay on the contract feed', () => {
  const now = new Date();
  const job = (id: string, pay: object) => makeJob(SOURCES[0], {
    sourceJobId: id, title: `Software Engineer ${id}`, applyUrl: `https://example.com/jobs/${id}`,
    postedAt: new Date(now.getTime() - 86_400_000).toISOString(), currency: 'USD', ...pay,
  }, now.toISOString())!;

  it('labels a card the same way for every provider', () => {
    expect(payText(job('a', { payMin: 90, payMax: 115, payPeriod: 'hourly' }))).toBe('$90–$115 / hr');
    expect(payText(job('b', { payMin: 85_000, payMax: 120_000, payPeriod: 'annually' }))).toBe('$85,000–$120,000 / yr');
    expect(payText(job('c', { payMin: 22.5, payPeriod: 'weekly' }))).toBe('From $22.50 / hr');
    // A role saved before periods were cleaned still reads correctly.
    expect(payText({ payMin: 50, payMax: 50, payPeriod: 'hourly', currency: 'USD' })).toBe('$50 / hr');
    expect(payText(job('d', { payMin: 702, payPeriod: 'hour' }))).toBe('Pay not listed');
  });

  it('sorts a role that lists one figure by that figure', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      await ensureDB(db);
      await db.exec('DELETE FROM jobs'); // the built in seed roles
      await jobStatement(db, job('low', { payMin: 15, payMax: 18, payPeriod: 'hour' })).run();
      await jobStatement(db, job('single', { payMin: 160, payPeriod: 'hour' })).run();
      await jobStatement(db, job('range', { payMin: 90, payMax: 115, payPeriod: 'hourly' })).run();
      await jobStatement(db, job('typo', { payMin: 702, payPeriod: 'hour' })).run();
      const feed = await jobFeed(db, new URLSearchParams('sort=pay'));
      expect(feed.jobs.map(j => j.sourceJobId)).toEqual(['single', 'range', 'low']);
    } finally { close(); }
  });

  it('keeps an enrichment answer stored before periods had one name', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      await ensureDB(db);
      await db.exec('DELETE FROM jobs'); // the built in seed roles
      const role = job('kept', { payMin: 90, payMax: 115, payPeriod: 'hourly' });
      await jobStatement(db, role).run();
      const save = (hash: string) => db.prepare(`INSERT OR REPLACE INTO job_enrichment(job_id,input_hash,provider,model,skills,seniority,normalized_title,remote,enriched_at)
        VALUES(?,?,'groq','openai/gpt-oss-20b','[]','unknown','','unknown',?)`).bind(role.id, hash, now.toISOString()).run();
      await save(inputHash(enrichmentInput({ ...role, payPeriod: 'hourly' })));
      expect(await pendingEnrichment(db, now)).toEqual([]);
      await save(inputHash(enrichmentInput({ ...role, payPeriod: 'hourly', payMin: 80 })));
      expect(await pendingEnrichment(db, now)).toHaveLength(1);
    } finally { close(); }
  });
});

describe('startup roles', () => {
  const role = (id: string, over: Partial<StartupRole>): StartupRole => ({
    id, title: id, team: null, location: 'Austin', remote: false, employmentType: null, postedAt: null, url: `https://example.com/${id}`,
    payMin: null, payMax: null, currency: 'USD', payInterval: null, summary: '', ...over,
  });

  it('stores checked pay and one spelling of each employment type', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      await ensureStartupTables(db);
      await saveRoles(db, 'base', [
        role('a', { payMin: 23, payMax: 25, payInterval: 'year', employmentType: 'Full Time' }),
        role('b', { employmentType: 'full time' }), role('c', { employmentType: 'Fulltime permanent' }),
        role('d', { employmentType: 'intern' }), role('e', { employmentType: 'Part Time' }), role('f', { employmentType: 'Seasonal' }),
        role('g', { team: 'Recruiting (1)' }), role('h', { team: 'Research (Biology)' }),
      ], new Date().toISOString());
      const rows = (await db.prepare('SELECT * FROM startup_jobs ORDER BY id').all<any>()).results;
      expect(rows[0]).toMatchObject({ pay_min: 23, pay_max: 25, pay_interval: 'hour' });
      expect(rows.slice(0, 6).map(r => r.employment_type)).toEqual(['Full-time', 'Full-time', 'Full-time', 'Intern', 'Part-time', 'Seasonal']);
      expect(rows.slice(6).map(r => r.team)).toEqual(['Recruiting', 'Research (Biology)']);
    } finally { close(); }
  });
});
