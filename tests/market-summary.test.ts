import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openSQLite } from '../server/sqlite';
import { ensureDB, jobStatement, markDuplicates } from '../server/db';
import { makeJob } from '../server/normalize';
import { SOURCES } from '../server/sources';
import { marketTrends } from '../server/trends';
import { TokenBudget, type EnrichmentProvider } from '../server/enrichment';
import { SUMMARY_MAX_TOKENS, latestSummary, parseSummary, summarizeWeek, summaryFigures, summaryProblems, unsupportedNumbers, weekStart } from '../server/market-summary';
import worker from '../server/index';

const DAY = 86_400_000;
// A Tuesday, so the summary week starts the day before.
const now = new Date('2026-12-01T18:00:00.000Z');
const groq: EnrichmentProvider = { name: 'groq', model: 'openai/gpt-oss-20b', apiKey: 'gsk_test' };
const gemini: EnrichmentProvider = { name: 'gemini', model: 'gemini-3.1-flash-lite', apiKey: 'gm_test' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const groqAnswer = (content: unknown, tokens = 1234) => json(200, { choices: [{ message: { content: JSON.stringify(content) } }], usage: { total_tokens: tokens } });
const noWait = async () => {};

describe('weekly market summary', () => {
  let sqlite: ReturnType<typeof openSQLite>;
  beforeEach(async () => {
    sqlite = openSQLite(':memory:');
    await ensureDB(sqlite.db);
    await sqlite.db.prepare('DELETE FROM jobs').run();
    for (let i = 0; i < 30; i++) {
      const posted = new Date(now.getTime() - (1 + (i % 50)) * DAY).toISOString();
      await jobStatement(sqlite.db, makeJob(SOURCES[i % 2], { sourceJobId: 'r' + i, title: (i % 3 ? 'Data Engineer ' : 'Software Engineer ') + i, applyUrl: 'https://example.com/jobs/' + i, postedAt: posted, description: 'Contract role.', skills: i % 2 ? ['SQL', 'Python'] : ['SQL'], payMin: 50 + i, payMax: 70 + i, payPeriod: 'hour', currency: 'USD' }, now.toISOString())!).run();
    }
    await markDuplicates(sqlite.db, now);
  });
  afterEach(() => sqlite.close());

  const figures = async () => summaryFigures(await marketTrends(sqlite.db, { weeks: 8, skillLimit: 10, now }));

  it('keys each summary to the Monday that starts its week in UTC', () => {
    expect(weekStart(now)).toBe('2026-11-30');
    expect(weekStart(new Date('2026-11-30T00:00:00Z'))).toBe('2026-11-30');
    expect(weekStart(new Date('2026-11-29T23:59:59Z'))).toBe('2026-11-23');
  });

  it('hands the model labelled figures with shares and medians worked out', async () => {
    const text = await figures();
    expect(text).toContain('Roles posted: 30 at 2 companies. 30 list an hourly rate.');
    expect(text).toMatch(/Skills, share of roles .*SQL 100% vs 100% \(steady\)/);
    expect(text).toMatch(/Hourly pay in US dollars over 30 roles: median \$\d+/);
  });

  it('rejects answers with numbers the figures do not hold', () => {
    const facts = 'Roles posted: 765 at 23 companies. Median $62. SQL 7% vs 9%.';
    expect(unsupportedNumbers({ headline: '765 roles this window', paragraphs: ['SQL fell from 9% to 7% across four weeks and pay held at $62.'] }, facts)).toEqual([]);
    expect(unsupportedNumbers({ headline: 'About 800 roles', paragraphs: ['Pay rose to $64.5 and 1,250 roles.'] }, facts)).toEqual(['800', '64.5', '1250']);
    const ok = JSON.stringify({ headline: 'Demand holds at 765 roles', paragraphs: ['There were 765 roles at 23 companies — a busy month.'] });
    expect(parseSummary(ok, facts)).toEqual({ headline: 'Demand holds at 765 roles', paragraphs: ['There were 765 roles at 23 companies, a busy month.'] });
    expect(parseSummary(JSON.stringify({ headline: 'Up to 900 roles', paragraphs: ['Busy.'] }), facts)).toBeNull();
    expect(parseSummary(JSON.stringify({ headline: 'x'.repeat(200), paragraphs: ['Busy.'] }), facts)).toBeNull();
    expect(parseSummary(JSON.stringify({ headline: 'Quiet', paragraphs: [] }), facts)).toBeNull();
    expect(parseSummary('not json', facts)).toBeNull();
  });

  it('writes one summary a week within the token cap and serves it', async () => {
    const bodies: any[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return groqAnswer({ headline: '30 contract roles in eight weeks', paragraphs: ['Employers posted 30 roles at 2 companies, and SQL showed up in every one.'] });
    }) as typeof globalThis.fetch;
    const first = await summarizeWeek(sqlite.db, [groq], { now, fetch, sleep: noWait });
    expect(first).toMatchObject({ status: 'done', weekStart: '2026-11-30', provider: 'groq:openai/gpt-oss-20b', tokens: 1234 });
    expect(bodies[0]).toMatchObject({ model: 'openai/gpt-oss-20b', max_completion_tokens: SUMMARY_MAX_TOKENS, reasoning_effort: 'low' });
    expect(bodies[0].response_format.json_schema.name).toBe('market_summary');
    expect(await summarizeWeek(sqlite.db, [groq], { now: new Date(now.getTime() + 2 * DAY), fetch, sleep: noWait })).toMatchObject({ status: 'exists' });
    expect(bodies).toHaveLength(1);
    expect(await latestSummary(sqlite.db)).toMatchObject({ weekStart: '2026-11-30', headline: '30 contract roles in eight weeks', provider: 'groq' });
    expect(await summaryProblems(sqlite.db)).toEqual([]);
    const served = await (await worker.fetch(new Request('https://atlas.test/api/market-summary'), { DB: sqlite.db })).json() as any;
    expect(served.paragraphs).toHaveLength(1);
  });

  it('falls back to Gemini, and skips the week without failing when every answer is unusable', async () => {
    const fetch = (async (url: string) => String(url).includes('groq')
      ? groqAnswer({ headline: 'Roughly 1,000 roles', paragraphs: ['Made up.'] })
      : json(200, { candidates: [{ content: { parts: [{ text: JSON.stringify({ headline: 'A steady market', paragraphs: ['30 roles at 2 companies.'] }) }] } }], usageMetadata: { totalTokenCount: 900 } })) as typeof globalThis.fetch;
    expect(await summarizeWeek(sqlite.db, [groq, gemini], { now, fetch, sleep: noWait })).toMatchObject({ status: 'done', provider: 'gemini:gemini-3.1-flash-lite', failures: { 'groq: numbers not in the figures: 1000': 1 } });

    await sqlite.db.prepare('DELETE FROM market_summaries').run();
    const down = (async () => json(503, { error: { status: 'UNAVAILABLE' } })) as typeof globalThis.fetch;
    const failed = await summarizeWeek(sqlite.db, [gemini], { now, fetch: down, sleep: noWait });
    expect(failed).toMatchObject({ status: 'failed', failures: { 'gemini: HTTP 503 UNAVAILABLE': 2 } });
    expect(await latestSummary(sqlite.db)).toBeNull();
  });

  it('skips without a key or with too few roles, and stays inside the shared budget', async () => {
    expect(await summarizeWeek(sqlite.db, [], { now })).toMatchObject({ status: 'skipped', reason: 'no provider key' });
    await sqlite.db.prepare("DELETE FROM jobs WHERE id NOT IN (SELECT id FROM jobs LIMIT 5)").run();
    expect((await summarizeWeek(sqlite.db, [groq], { now })).reason).toMatch(/^only \d+ roles/);
    await sqlite.db.prepare('DELETE FROM jobs').run();
    for (let i = 0; i < 25; i++) await jobStatement(sqlite.db, makeJob(SOURCES[0], { sourceJobId: 'b' + i, title: 'Data Engineer ' + i, applyUrl: 'https://example.com/b/' + i, postedAt: new Date(now.getTime() - DAY).toISOString(), description: 'Contract role.' }, now.toISOString())!).run();
    await markDuplicates(sqlite.db, now);
    const spent = new TokenBudget({ groq: { tokensPerMinute: 6500, tokensPerRun: 100 }, gemini: { tokensPerMinute: 6500, tokensPerRun: 100 } }, Date.now, noWait);
    const fetch = (async () => { throw new Error('should not be called'); }) as unknown as typeof globalThis.fetch;
    expect(await summarizeWeek(sqlite.db, [groq], { now, fetch, budget: spent })).toMatchObject({ status: 'failed', failures: { 'groq: run token budget used': 1 } });
  });

  it('flags stored summaries that break the publishing rules', async () => {
    await summarizeWeek(sqlite.db, [], { now });
    await sqlite.db.prepare("INSERT INTO market_summaries VALUES('2026-12-02','Big week','[\"Up 400 roles.\"]','Roles posted: 30.','openai','m',10,'2026-12-02T00:00:00Z')").run();
    const problems = (await summaryProblems(sqlite.db)).map(p => p.problem);
    expect(problems).toEqual(['week_start is not a Monday date', 'numbers not in its figures: 400', 'unknown provider "openai"']);
  });
});
