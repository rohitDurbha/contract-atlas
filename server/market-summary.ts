// A short weekly market summary written by the free Groq or Gemini tier.
//
// The first refresh of each week (weeks start on Monday, UTC) turns the
// market_trends figures into a few plain paragraphs for contract job seekers
// and stores them in the snapshot, so the trends page reads a row and never
// calls a model. Every number in the answer must already appear in the
// figures it was given, so a summary that invents a count or a rate is
// thrown away rather than published. A missing key or a failing provider
// skips the week's summary and never fails the refresh.
import { z } from 'zod';
import { marketTrends, type MarketTrends } from './trends.js';
import { AnswerRejected, ENRICHMENT_MODELS, PROVIDER_LIMITS, TokenBudget, requestJson, type EnrichmentProvider, type JsonTask } from './enrichment.js';
import { skillMomentum } from './momentum.js';
import type { Database } from './database.js';

export const SUMMARY_TABLE_SQL = 'CREATE TABLE IF NOT EXISTS market_summaries (week_start TEXT PRIMARY KEY,headline TEXT NOT NULL,paragraphs TEXT NOT NULL,figures TEXT NOT NULL,provider TEXT NOT NULL,model TEXT NOT NULL,tokens INTEGER NOT NULL,generated_at TEXT NOT NULL)';
// The summary looks back over this many weeks, so it can compare the last
// four weeks with the four before.
export const SUMMARY_WEEKS = 8;
// Older summaries are dropped so the snapshot stays small.
export const SUMMARY_KEEP_WEEKS = 12;
// Too few roles make for a summary of noise.
export const SUMMARY_MIN_ROLES = 20;
// The answer is about 250 tokens and gpt-oss reasons first on low effort, so
// 900 leaves room for both. With about 600 input tokens a call costs at most
// 1,500 tokens, once a week, which is under 1% of Groq's 200,000 a day for
// openai/gpt-oss-20b and well inside its 8,000 a minute.
export const SUMMARY_MAX_TOKENS = 900;
export const HEADLINE_MAX = 140;
export const PARAGRAPH_MAX = 700;

const DAY_MS = 86_400_000;

// The Monday (UTC) that starts the week holding `now`, as YYYY-MM-DD.
export function weekStart(now: Date): string {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}

const pct = (part: number, whole: number) => whole ? Math.round(part / whole * 100) : 0;
const usd = (n: number) => `$${Math.round(n)}`;

// The figures the model writes from, as short labelled lines. Shares and
// medians are worked out here, so the model never has to do arithmetic.
export function summaryFigures(t: MarketTrends): string {
  const lines = [
    `Window: the ${t.window.weeks} weeks to ${t.window.to.slice(0, 10)}.`,
    `Roles posted: ${t.totals.roles} at ${t.totals.companies} companies. ${t.totals.withHourlyPay} list an hourly rate.`,
    `Roles that list skills: ${t.skillWindows.recent} in the last 4 weeks and ${t.skillWindows.prior} in the 4 weeks before. Skill shares are read over these roles only.`,
    `New roles by week (week starting): ${t.volume.map(v => `${v.weekStart} ${v.roles}`).join(', ')}.`,
    `Categories: ${t.categories.slice(0, 6).map(c => `${c.name} ${c.roles} (${pct(c.roles, t.totals.roles)}%)`).join(', ')}.`,
    `Skills, share of roles that list skills in the last 4 weeks against the 4 weeks before: ${t.topSkills.slice(0, 10).map(s => {
      const m = skillMomentum(s.recent, s.prior, t.skillWindows.recent, t.skillWindows.prior);
      return `${s.name} ${pct(s.recent, t.skillWindows.recent)}% vs ${pct(s.prior, t.skillWindows.prior)}% (${m === 'falling' ? 'cooling' : m})`;
    }).join(', ')}.`,
  ];
  const overall = t.pay.overall.find(p => p.currency === 'USD');
  if (overall) lines.push(`Hourly pay in US dollars over ${overall.roles} roles: median ${usd(overall.median)}, middle half ${usd(overall.p25)} to ${usd(overall.p75)}.`);
  const byCategory = t.pay.byCategory.filter(p => p.currency === 'USD' && p.roles >= 3).sort((a, b) => b.median - a.median).slice(0, 6);
  if (byCategory.length) lines.push(`Median hourly pay by category in US dollars: ${byCategory.map(p => `${p.category} ${usd(p.median)} over ${p.roles} roles`).join(', ')}.`);
  return lines.join('\n');
}

export const SUMMARY_SYSTEM_PROMPT = [
  'You write a short weekly market note for people looking for technical contract work.',
  'Use only the figures you are given. Every number you write must appear in the figures exactly as written there, and you must not add, subtract, round or estimate numbers.',
  'Write a headline under 15 words and two or three short paragraphs of plain, friendly English, about 150 words in total.',
  'Cover how posting volume moved, which skills are rising or cooling, and what listed hourly pay looks like. Mention a category only when the figures support it.',
  'Do not give advice about any company, do not guess at causes, and do not use em dashes, colons or semicolons.',
  'Reply with JSON only.',
].join(' ');

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: { headline: { type: 'string' }, paragraphs: { type: 'array', items: { type: 'string' } } },
  required: ['headline', 'paragraphs'],
  additionalProperties: false,
} as const;

export interface MarketSummary { headline: string; paragraphs: string[] }

const answer = z.object({ headline: z.string(), paragraphs: z.array(z.string()) });
// Numbers in the text, with thousands separators removed.
const numbersIn = (text: string) => (text.replace(/(\d),(\d{3})/g, '$1$2').match(/\d+(?:\.\d+)?/g) ?? []).map(n => String(Number(n)));
// Small whole numbers turn up in plain wording such as "the last four weeks"
// or "2 of the top skills" and are always allowed.
const SMALL_NUMBER = 12;

// Numbers in the summary that the figures do not contain.
export function unsupportedNumbers(summary: MarketSummary, figures: string): string[] {
  const known = new Set(numbersIn(figures));
  return [...new Set(numbersIn([summary.headline, ...summary.paragraphs].join(' ')))].filter(n => !known.has(n) && !(Number.isInteger(Number(n)) && Number(n) <= SMALL_NUMBER));
}

// Cleans an answer and checks its shape and its numbers. Returns null when
// the answer cannot be published.
export function parseSummary(text: string, figures: string): MarketSummary | null {
  let raw: unknown;
  try { raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); } catch { return null; }
  const parsed = answer.safeParse(raw);
  if (!parsed.success) return null;
  const tidy = (s: string) => s.replace(/\s*—\s*/g, ', ').replace(/\s+/g, ' ').trim();
  const summary = { headline: tidy(parsed.data.headline), paragraphs: parsed.data.paragraphs.map(tidy).filter(Boolean) };
  return summaryShapeProblem(summary) || unsupportedNumbers(summary, figures).length ? null : summary;
}

// Like parseSummary, but names the reason an answer was refused, for the run log.
function checkedSummary(text: string, figures: string): MarketSummary {
  const summary = parseSummary(text, figures);
  if (summary) return summary;
  let raw: any;
  try { raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); } catch { throw new AnswerRejected(text.trim() ? 'answer was not JSON' : 'empty answer'); }
  if (!answer.safeParse(raw).success) throw new AnswerRejected('answer did not match the schema');
  const shaped = { headline: String(raw.headline).trim(), paragraphs: (raw.paragraphs as string[]).map(p => p.trim()).filter(Boolean) };
  const shape = summaryShapeProblem(shaped);
  if (shape) throw new AnswerRejected(shape);
  throw new AnswerRejected(`numbers not in the figures: ${unsupportedNumbers(shaped, figures).slice(0, 4).join(' ')}`);
}

function summaryShapeProblem(s: MarketSummary): string | null {
  if (!s.headline || s.headline.length > HEADLINE_MAX) return `headline is empty or longer than ${HEADLINE_MAX} characters`;
  if (s.paragraphs.length < 1 || s.paragraphs.length > 4) return 'needs one to four paragraphs';
  if (s.paragraphs.some(p => !p.trim() || p.length > PARAGRAPH_MAX)) return `a paragraph is empty or longer than ${PARAGRAPH_MAX} characters`;
  return null;
}

export interface StoredSummary extends MarketSummary { weekStart: string; provider: string; model: string; generatedAt: string }

async function hasTable(db: Database): Promise<boolean> {
  return !!await db.prepare("SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='market_summaries'").first();
}

// The newest stored summary, or null. Snapshots that predate the table have none.
export async function latestSummary(db: Database): Promise<StoredSummary | null> {
  if (!await hasTable(db)) return null;
  const r = await db.prepare('SELECT * FROM market_summaries ORDER BY week_start DESC LIMIT 1').first<any>();
  if (!r) return null;
  return { weekStart: r.week_start, headline: r.headline, paragraphs: JSON.parse(r.paragraphs), provider: r.provider, model: r.model, generatedAt: r.generated_at };
}

export interface SummaryRunResult {
  status: 'skipped' | 'exists' | 'done' | 'failed' | 'error';
  weekStart: string;
  reason?: string;
  provider?: string;
  tokens?: number;
  failures?: Record<string, number>;
}

export interface SummaryRunOptions { now?: Date; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; budget?: TokenBudget }

// Writes this week's summary when none is stored yet. It never throws.
export async function summarizeWeek(db: Database, providers: EnrichmentProvider[], options: SummaryRunOptions = {}): Promise<SummaryRunResult> {
  const now = options.now ?? new Date();
  const result: SummaryRunResult = { status: 'skipped', weekStart: weekStart(now) };
  try {
    await db.prepare(SUMMARY_TABLE_SQL).run();
    await db.prepare('DELETE FROM market_summaries WHERE week_start<?').bind(new Date(Date.parse(result.weekStart) - SUMMARY_KEEP_WEEKS * 7 * DAY_MS).toISOString().slice(0, 10)).run();
    if (!providers.length) { result.reason = 'no provider key'; return result; }
    if (await db.prepare('SELECT 1 AS present FROM market_summaries WHERE week_start=?').bind(result.weekStart).first()) { result.status = 'exists'; return result; }
    const trends = await marketTrends(db, { weeks: SUMMARY_WEEKS, skillLimit: 10, now });
    if (trends.totals.roles < SUMMARY_MIN_ROLES) { result.reason = `only ${trends.totals.roles} roles in the window`; return result; }
    const figures = summaryFigures(trends);
    const task: JsonTask = { system: SUMMARY_SYSTEM_PROMPT, input: figures, schemaName: 'market_summary', schema: RESPONSE_SCHEMA, maxTokens: SUMMARY_MAX_TOKENS };
    const budget = options.budget ?? new TokenBudget(PROVIDER_LIMITS, Date.now, options.sleep);
    const onFailure = (reason: string) => { result.failures ??= {}; result.failures[reason] = (result.failures[reason] ?? 0) + 1; };
    const got = await requestJson(providers, task, text => checkedSummary(text, figures), { fetch: options.fetch, sleep: options.sleep, budget, onFailure, timeoutMs: 60_000 });
    if (!got) { result.status = 'failed'; return result; }
    await db.prepare('INSERT INTO market_summaries(week_start,headline,paragraphs,figures,provider,model,tokens,generated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(week_start) DO NOTHING')
      .bind(result.weekStart, got.value.headline, JSON.stringify(got.value.paragraphs), figures, got.provider.name, got.provider.model, got.tokens, now.toISOString()).run();
    Object.assign(result, { status: 'done', provider: `${got.provider.name}:${got.provider.model}`, tokens: got.tokens });
  } catch (error) {
    result.status = 'error';
    result.reason = error instanceof Error ? error.message : String(error);
  }
  return result;
}

export interface SummaryProblem { weekStart: string; problem: string }

// Checks every stored summary with the same rules used when it was saved, so
// verify:free can stop a publish that would show a malformed or invented note.
export async function summaryProblems(db: Database): Promise<SummaryProblem[]> {
  if (!await hasTable(db)) return [];
  const out: SummaryProblem[] = [];
  for (const r of (await db.prepare('SELECT * FROM market_summaries ORDER BY week_start').all<any>()).results) {
    const add = (problem: string) => out.push({ weekStart: r.week_start, problem });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.week_start) || weekStart(new Date(r.week_start + 'T12:00:00Z')) !== r.week_start) add('week_start is not a Monday date');
    let paragraphs: unknown;
    try { paragraphs = JSON.parse(r.paragraphs); } catch { paragraphs = undefined; }
    if (!Array.isArray(paragraphs) || paragraphs.some(p => typeof p !== 'string')) { add('paragraphs is not a JSON list of text'); continue; }
    const summary = { headline: String(r.headline ?? ''), paragraphs: paragraphs as string[] };
    const shape = summaryShapeProblem(summary);
    if (shape) add(shape);
    const invented = unsupportedNumbers(summary, String(r.figures ?? ''));
    if (invented.length) add(`numbers not in its figures: ${invented.slice(0, 5).join(', ')}`);
    if (!Object.keys(ENRICHMENT_MODELS).includes(r.provider)) add(`unknown provider ${JSON.stringify(r.provider)}`);
    if (!String(r.model ?? '').trim()) add('empty model name');
    if (!(Number.isInteger(r.tokens) && r.tokens >= 0)) add('tokens is not a whole number');
    if (Number.isNaN(Date.parse(r.generated_at ?? ''))) add('generated_at is not a date');
  }
  return out;
}
