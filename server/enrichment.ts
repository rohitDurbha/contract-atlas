// LLM enrichment of roles at collection time.
//
// The refresh workflow sends each new or changed role to a free LLM tier and
// stores the structured answer in the job_enrichment table of the snapshot,
// so the site and the MCP tools read plain columns with no runtime AI cost.
// Groq is the default provider and Gemini is the fallback. Without a key the
// module does nothing, and a failing provider never stops a refresh.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { feedScopeSql, hydrate } from './db.js';
import { SOURCES } from './sources.js';
import type { Database } from './database.js';
import type { Job } from '../src/types.js';

// Bump when the prompt or the stored fields change, so every role is
// enriched again on the next refresh.
export const ENRICHMENT_VERSION = 1;

// Default models, overridable with ENRICH_GROQ_MODEL and ENRICH_GEMINI_MODEL
// when a provider retires one.
export const ENRICHMENT_MODELS = {
  groq: 'openai/gpt-oss-20b',
  gemini: 'gemini-3.1-flash-lite',
} as const;

export type ProviderName = keyof typeof ENRICHMENT_MODELS;
export interface EnrichmentProvider { name: ProviderName; model: string; apiKey: string }

export const SENIORITY = ['intern', 'junior', 'mid', 'senior', 'lead', 'principal', 'unknown'] as const;
export const REMOTE = ['remote', 'hybrid', 'onsite', 'unknown'] as const;
// Same sanity band as the pay model and the market trends figures.
const HOURLY_FLOOR = 5;
const HOURLY_CEILING = 1000;
const MAX_SKILLS = 15;
// Change detection reads this much of the description, so a role is
// enriched again only when this part of its text changes.
const HASHED_DESCRIPTION_CHARS = 6000;
// The prompt sends less. Skills, seniority and the title are almost always
// near the top of a posting, and sentences that mention pay further down are
// kept, so a call costs about 700 input tokens at most instead of 1,700.
export const PROMPT_DESCRIPTION_CHARS = 2000;
const PAY_EXCERPT_CHARS = 400;

// Free tier limits, from the Groq rate limits page for openai/gpt-oss-20b
// (10 requests and 8,000 tokens a minute, 100 requests and 200,000 tokens a
// day, read Dec 14, 2026) and conservative figures for Gemini Flash Lite,
// whose free tier is shown only in the account's AI Studio dashboard. The
// per minute figures are kept under the real limits. The per run figures share
// the daily allowance over about 28 refreshes a day, counting the hourly
// schedule and code pushes, so Groq gets 3 requests a run (84 a day, leaving
// room for the weekly market note) and Gemini answers the rest. New roles
// arrive at the same pace whatever the schedule, so each hourly run needs
// about half of what a two hour run did. A provider whose run share is spent
// is skipped for the rest of that run, and its roles wait for the next run.
export interface ProviderLimit { tokensPerMinute: number; tokensPerRun: number; requestsPerMinute?: number; requestsPerRun?: number }
export const PROVIDER_LIMITS: Record<ProviderName, ProviderLimit> = {
  groq: { tokensPerMinute: 6500, tokensPerRun: 6_000, requestsPerMinute: 8, requestsPerRun: 3 },
  gemini: { tokensPerMinute: 200_000, tokensPerRun: 30_000, requestsPerMinute: 10, requestsPerRun: 20 },
};
// Upper bound on the tokens a call writes, reasoning included. Groq is held to
// it with max_completion_tokens and low reasoning effort, and Gemini with
// maxOutputTokens. The answer itself is under 150 tokens.
export const MAX_COMPLETION_TOKENS = 600;

export interface Enrichment {
  skills: string[];
  seniority: (typeof SENIORITY)[number];
  normalizedTitle: string;
  remote: (typeof REMOTE)[number];
  hourlyPayMin: number | null;
  hourlyPayMax: number | null;
}

// Picks the provider from the environment. Groq wins when both keys are set,
// and the other provider is returned as the fallback.
export function providersFromEnv(env: Record<string, string | undefined> = process.env): EnrichmentProvider[] {
  const out: EnrichmentProvider[] = [];
  const groq = env.GROQ_API_KEY?.trim(), gemini = env.GEMINI_API_KEY?.trim();
  if (groq) out.push({ name: 'groq', model: env.ENRICH_GROQ_MODEL?.trim() || ENRICHMENT_MODELS.groq, apiKey: groq });
  if (gemini) out.push({ name: 'gemini', model: env.ENRICH_GEMINI_MODEL?.trim() || ENRICHMENT_MODELS.gemini, apiKey: gemini });
  return out;
}

function plainText(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

// The role text that goes into the prompt. Only these fields are sent, so a
// change to anything else (such as last_seen_at) does not trigger new calls.
type InputJob = Pick<Job, 'title' | 'company' | 'location' | 'workMode' | 'description' | 'payMin' | 'payMax' | 'payPeriod' | 'currency'>;

const PAY_SENTENCE = /\$\s?\d|\d\s?(?:usd|eur|gbp)\b|per hour|\/\s?h(?:ou)?r\b|hourly|salary|compensation|pay rate|rate of pay|w-?2 rate|c2c rate/i;

// The description the prompt sends. A long one keeps its opening and any
// later sentences that mention pay, so the model can still read the rate.
export function promptDescription(text: string, limit = PROMPT_DESCRIPTION_CHARS): string {
  if (text.length <= limit) return text;
  const head = text.slice(0, limit);
  const pay: string[] = [];
  let used = 0;
  for (const sentence of text.slice(limit).split(/(?<=[.!?;])\s+/)) {
    if (!PAY_SENTENCE.test(sentence)) continue;
    const piece = sentence.trim().slice(0, PAY_EXCERPT_CHARS - used);
    if (!piece) break;
    pay.push(piece);
    used += piece.length;
    if (used >= PAY_EXCERPT_CHARS) break;
  }
  return pay.length ? `${head} ... ${pay.join(' ')}` : head;
}

// The text that decides whether a role needs a new answer. It is the same
// text earlier versions sent, so shortening the prompt did not make every
// stored answer look out of date.
export function enrichmentInput(job: InputJob): string {
  return roleText(job, plainText(job.description || '').slice(0, HASHED_DESCRIPTION_CHARS));
}

// The text the prompt sends for a role.
export function enrichmentPrompt(job: InputJob): string {
  return roleText(job, promptDescription(plainText(job.description || '')));
}

function roleText(job: InputJob, description: string): string {
  const pay = job.payMin != null || job.payMax != null
    ? `${job.payMin ?? ''}-${job.payMax ?? ''} ${job.currency ?? ''} per ${job.payPeriod ?? 'unknown period'}`
    : 'not listed';
  return [
    `Title: ${job.title}`,
    `Company: ${job.company}`,
    `Location: ${job.location}`,
    `Listed work mode: ${job.workMode}`,
    `Listed pay: ${pay}`,
    `Description: ${description}`,
  ].join('\n');
}

export function inputHash(input: string): string {
  return createHash('sha256').update(`v${ENRICHMENT_VERSION}\n${input}`).digest('hex');
}

export const SYSTEM_PROMPT = [
  'You extract structured facts from one contract job posting.',
  'Answer with a single JSON object and nothing else, using exactly these keys.',
  'skills is a list of up to 15 concrete technical skills, tools or languages the role asks for, each a short name such as "Python" or "AWS".',
  `seniority is one of ${SENIORITY.join(', ')}.`,
  'normalizedTitle is a short plain job title without company names, locations, contract terms or requisition codes, such as "Senior Data Engineer".',
  `remote is one of ${REMOTE.join(', ')}.`,
  'hourlyPayMin and hourlyPayMax are the hourly pay range in the posting currency when the posting states pay. Convert yearly pay by dividing by 2080. Use null when no pay is stated. Never guess.',
].join(' ');

// JSON schema shared by both providers' structured output modes.
const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    skills: { type: 'array', items: { type: 'string' } },
    seniority: { type: 'string', enum: [...SENIORITY] },
    normalizedTitle: { type: 'string' },
    remote: { type: 'string', enum: [...REMOTE] },
    hourlyPayMin: { type: ['number', 'null'] },
    hourlyPayMax: { type: ['number', 'null'] },
  },
  required: ['skills', 'seniority', 'normalizedTitle', 'remote', 'hourlyPayMin', 'hourlyPayMax'],
  additionalProperties: false,
} as const;

const pay = z.union([z.number(), z.string(), z.null()]).optional().transform(v => {
  const n = typeof v === 'string' ? Number(v.replace(/[^0-9.]/g, '')) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= HOURLY_FLOOR && n <= HOURLY_CEILING ? Math.round(n * 100) / 100 : null;
});
const answer = z.object({
  skills: z.array(z.unknown()).catch([]),
  seniority: z.string().catch('unknown'),
  normalizedTitle: z.string().catch(''),
  remote: z.string().catch('unknown'),
  hourlyPayMin: pay,
  hourlyPayMax: pay,
});

// Validates and cleans a model answer. Unknown labels become "unknown", odd
// skills are dropped, pay outside the sanity band becomes null and a reversed
// range is swapped. Returns null when the text is not a JSON object at all.
export function parseEnrichment(text: string): Enrichment | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  } catch {
    return null;
  }
  const parsed = answer.safeParse(raw);
  if (!parsed.success) return null;
  const a = parsed.data;
  const seen = new Set<string>();
  const skills: string[] = [];
  for (const s of a.skills) {
    if (typeof s !== 'string') continue;
    const name = s.replace(/\s+/g, ' ').trim();
    if (!name || name.length > 40 || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    skills.push(name);
    if (skills.length === MAX_SKILLS) break;
  }
  const seniority = a.seniority.toLowerCase().trim();
  const remote = a.remote.toLowerCase().replace(/[^a-z]/g, '');
  let [min, max] = [a.hourlyPayMin, a.hourlyPayMax];
  if (min != null && max != null && min > max) [min, max] = [max, min];
  return {
    skills,
    seniority: (SENIORITY as readonly string[]).includes(seniority) ? seniority as Enrichment['seniority'] : 'unknown',
    normalizedTitle: a.normalizedTitle.replace(/\s+/g, ' ').trim().slice(0, 120),
    remote: (REMOTE as readonly string[]).includes(remote) ? remote as Enrichment['remote'] : 'unknown',
    hourlyPayMin: min,
    hourlyPayMax: max,
  };
}

type Fetch = typeof fetch;

// The short error code a provider sends with a failed call, such as Groq's
// json_validate_failed or Gemini's RESOURCE_EXHAUSTED, so a refresh log shows
// why calls failed without printing whole response bodies.
class ProviderHttpError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterMs: number | null) { super(message); }
}

// Busy and rate limited answers are worth one more try after a short wait.
const RETRY_STATUSES = new Set([429, 503]);
// Used when a busy provider does not say how long to wait.
const DEFAULT_RETRY_MS = 5000;
// A provider that asks for a longer wait than this is skipped for the call.
export const MAX_RETRY_WAIT_MS = 20_000;

// Reads Retry-After in seconds or as a date. Groq sends seconds on a 429.
function retryAfterMs(response: Response, now = Date.now()): number | null {
  const value = response.headers.get('retry-after')?.trim();
  if (!value) return null;
  if (/^\d+(\.\d+)?$/.test(value)) return Math.ceil(Number(value) * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

async function failed(response: Response): Promise<ProviderHttpError> {
  return new ProviderHttpError(`HTTP ${response.status}${await errorCode(response)}`, response.status, retryAfterMs(response));
}

async function errorCode(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: { code?: unknown; status?: unknown; type?: unknown } | string };
    const e = body?.error;
    const code = typeof e === 'object' && e ? [e.code, e.status, e.type].find(v => typeof v === 'string' && /^[\w.-]{1,60}$/.test(v)) : undefined;
    return code ? ` ${code}` : '';
  } catch {
    return '';
  }
}

// Tidies a failure message into a short reason that is safe to log and to
// count, keeping only the first line and dropping anything that looks like a key.
function failureReason(provider: EnrichmentProvider, error: unknown): string {
  const raw = error instanceof Error ? (error.name === 'TimeoutError' || error.name === 'AbortError' ? 'timed out' : error.message) : String(error);
  const message = raw.split('\n')[0].split(provider.apiKey).join('***').slice(0, 80).trim() || 'unknown error';
  return `${provider.name}: ${message}`;
}

interface CallResult { text: string; tokens: number | null }

// One structured call. Enrichment and the weekly market summary share the
// same providers, pacing and retry rules and differ only in this.
export interface JsonTask { system: string; input: string; schemaName: string; schema: object; maxTokens: number }
const enrichmentTask = (input: string): JsonTask => ({ system: SYSTEM_PROMPT, input, schemaName: 'job_enrichment', schema: RESPONSE_SCHEMA, maxTokens: MAX_COMPLETION_TOKENS });

async function callGroq(provider: EnrichmentProvider, task: JsonTask, fetchImpl: Fetch, signal: AbortSignal): Promise<CallResult> {
  const response = await fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify({
      model: provider.model,
      temperature: 0,
      max_completion_tokens: task.maxTokens,
      // gpt-oss thinks before answering and those tokens count against the
      // free tier, so a simple extraction asks for as little as possible.
      ...(/gpt-oss/.test(provider.model) ? { reasoning_effort: 'low' } : {}),
      messages: [{ role: 'system', content: task.system }, { role: 'user', content: task.input }],
      response_format: { type: 'json_schema', json_schema: { name: task.schemaName, schema: task.schema } },
    }),
  });
  if (!response.ok) throw await failed(response);
  const data = await response.json() as { choices?: { message?: { content?: string } }[]; usage?: { total_tokens?: number } };
  return { text: data.choices?.[0]?.message?.content ?? '', tokens: tokenCount(data.usage?.total_tokens) };
}

function tokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

async function callGemini(provider: EnrichmentProvider, task: JsonTask, fetchImpl: Fetch, signal: AbortSignal): Promise<CallResult> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(provider.model)}:generateContent`;
  const response = await fetchImpl(url, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', 'x-goog-api-key': provider.apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: task.system }] },
      contents: [{ role: 'user', parts: [{ text: task.input }] }],
      generationConfig: { temperature: 0, maxOutputTokens: task.maxTokens, responseMimeType: 'application/json', responseJsonSchema: task.schema },
    }),
  });
  if (!response.ok) throw await failed(response);
  const data = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[]; usageMetadata?: { totalTokenCount?: number } };
  return { text: data.candidates?.[0]?.content?.parts?.map(p => p.text ?? '').join('') ?? '', tokens: tokenCount(data.usageMetadata?.totalTokenCount) };
}

// A rough count before the call, about four characters a token, plus the
// most the answer can use. Used for pacing until the provider reports the
// real figure.
export function estimateTokens(input: string, task: Pick<JsonTask, 'system' | 'maxTokens'> = { system: SYSTEM_PROMPT, maxTokens: MAX_COMPLETION_TOKENS }): number {
  return Math.ceil((task.system.length + input.length) / 4) + task.maxTokens;
}

// Keeps each provider inside its tokens and requests per minute and its share
// of the daily allowance for one run. Calls are recorded with the tokens the
// provider reports, or the estimate when it reports none, and a refused call
// still counts as a request, since providers count it.
export class TokenBudget {
  private readonly calls = new Map<ProviderName, { at: number; tokens: number }[]>();
  readonly used: Partial<Record<ProviderName, number>> = {};
  readonly requests: Partial<Record<ProviderName, number>> = {};
  constructor(
    private readonly limits: Record<ProviderName, ProviderLimit> = PROVIDER_LIMITS,
    private readonly clock: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
  ) {}

  // Waits until the call fits in the last minute's allowance. Returns false
  // without waiting when the run allowance would be exceeded.
  async reserve(provider: ProviderName, estimate: number): Promise<boolean> {
    const limit = this.limits[provider];
    if ((this.used[provider] ?? 0) + estimate > limit.tokensPerRun) return false;
    if (limit.requestsPerRun != null && (this.requests[provider] ?? 0) >= limit.requestsPerRun) return false;
    const calls = this.calls.get(provider) ?? [];
    this.calls.set(provider, calls);
    for (;;) {
      const now = this.clock();
      while (calls.length && calls[0].at <= now - 60_000) calls.shift();
      const recent = calls.reduce((sum, c) => sum + c.tokens, 0);
      const roomForRequest = limit.requestsPerMinute == null || calls.length < limit.requestsPerMinute;
      if (!calls.length || (recent + estimate <= limit.tokensPerMinute && roomForRequest)) return true;
      await this.sleep(calls[0].at + 60_000 - now + 50);
    }
  }

  // True once a provider has made every request its run share allows.
  requestShareSpent(provider: ProviderName): boolean {
    const cap = this.limits[provider].requestsPerRun;
    return cap != null && (this.requests[provider] ?? 0) >= cap;
  }

  record(provider: ProviderName, tokens: number): void {
    const calls = this.calls.get(provider) ?? [];
    calls.push({ at: this.clock(), tokens });
    this.calls.set(provider, calls);
    this.used[provider] = (this.used[provider] ?? 0) + tokens;
    this.requests[provider] = (this.requests[provider] ?? 0) + 1;
  }
}

export interface EnrichResult { enrichment: Enrichment; provider: EnrichmentProvider }

// Tries each provider in order and returns the first valid answer, or null
// when every provider failed or answered with something unusable.
// Each provider that fails is reported through onFailure with a short reason,
// so a refresh can say why calls failed.
// A rate limited (429) or busy (503) provider is tried once more after the
// wait it asks for, up to MAX_RETRY_WAIT_MS, before moving to the next one.
// Thrown by a parser passed to requestJson to name why an answer was refused,
// so the refresh log says more than that it did not match.
export class AnswerRejected extends Error {}

export interface RequestOptions { fetch?: Fetch; timeoutMs?: number; onFailure?: (reason: string) => void; sleep?: (ms: number) => Promise<void>; budget?: TokenBudget }

export async function requestEnrichment(providers: EnrichmentProvider[], input: string, options: RequestOptions = {}): Promise<EnrichResult | null> {
  const answer = await requestJson(providers, enrichmentTask(input), parseEnrichment, options);
  return answer && { enrichment: answer.value, provider: answer.provider };
}

// Sends one task to each provider in turn and returns the first answer that
// parse accepts, with the provider and the tokens it reported.
export async function requestJson<T>(providers: EnrichmentProvider[], task: JsonTask, parse: (text: string) => T | null, options: RequestOptions = {}): Promise<{ value: T; provider: EnrichmentProvider; tokens: number } | null> {
  const fetchImpl = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const estimate = estimateTokens(task.input, task);
  for (const provider of providers) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (options.budget && !(await options.budget.reserve(provider.name, estimate))) {
        options.onFailure?.(`${provider.name}: run ${options.budget.requestShareSpent(provider.name) ? 'request' : 'token'} budget used`);
        break;
      }
      try {
        const signal = AbortSignal.timeout(options.timeoutMs ?? 30_000);
        let call: CallResult;
        try {
          call = provider.name === 'groq' ? await callGroq(provider, task, fetchImpl, signal) : await callGemini(provider, task, fetchImpl, signal);
        } catch (error) {
          // A refused call still counts toward the minute, since providers
          // count the request. It is recorded at the estimate.
          options.budget?.record(provider.name, error instanceof ProviderHttpError ? Math.min(estimate, 200) : estimate);
          throw error;
        }
        options.budget?.record(provider.name, call.tokens ?? estimate);
        const text = call.text;
        let value: T | null;
        try { value = parse(text); }
        catch (error) {
          // A parser can throw AnswerRejected to say why it refused an answer.
          if (!(error instanceof AnswerRejected)) throw error;
          options.onFailure?.(`${provider.name}: ${error.message}`);
          break;
        }
        if (value) return { value, provider, tokens: call.tokens ?? estimate };
        options.onFailure?.(`${provider.name}: ${text.trim() ? 'answer did not match the schema' : 'empty answer'}`);
        break;
      } catch (error) {
        options.onFailure?.(failureReason(provider, error));
        const wait = error instanceof ProviderHttpError && RETRY_STATUSES.has(error.status) ? error.retryAfterMs ?? DEFAULT_RETRY_MS : null;
        if (attempt > 0 || wait == null || wait > MAX_RETRY_WAIT_MS) break;
        await sleep(wait);
      }
    }
  }
  return null;
}

export async function saveEnrichment(db: Database, jobId: string, hash: string, result: EnrichResult, now = new Date()): Promise<void> {
  const e = result.enrichment;
  await db.prepare(`INSERT INTO job_enrichment(job_id,input_hash,provider,model,skills,seniority,normalized_title,remote,pay_min,pay_max,enriched_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(job_id) DO UPDATE SET input_hash=excluded.input_hash,provider=excluded.provider,model=excluded.model,skills=excluded.skills,seniority=excluded.seniority,normalized_title=excluded.normalized_title,remote=excluded.remote,pay_min=excluded.pay_min,pay_max=excluded.pay_max,enriched_at=excluded.enriched_at`)
    .bind(jobId, hash, result.provider.name, result.provider.model, JSON.stringify(e.skills), e.seniority, e.normalizedTitle, e.remote, e.hourlyPayMin, e.hourlyPayMax, now.toISOString()).run();
}

export async function loadEnrichment(db: Database, jobId: string): Promise<(Enrichment & { inputHash: string; provider: string; model: string; enrichedAt: string }) | null> {
  const r = await db.prepare('SELECT * FROM job_enrichment WHERE job_id=?').bind(jobId).first<any>();
  if (!r) return null;
  return {
    skills: JSON.parse(r.skills), seniority: r.seniority, normalizedTitle: r.normalized_title, remote: r.remote,
    hourlyPayMin: r.pay_min, hourlyPayMax: r.pay_max, inputHash: r.input_hash, provider: r.provider, model: r.model, enrichedAt: r.enriched_at,
  };
}

// input is the change detection text the hash is taken from, and prompt is
// the shorter text actually sent.
export interface PendingEnrichment { jobId: string; input: string; prompt: string; hash: string }

// Pay periods used to be stored as each provider spelled them. An answer whose
// hash differs only by that spelling is still current, so it is not asked again.
const OLD_PERIOD_NAMES: Record<string, string> = { hour: 'hourly', year: 'annually' };

// Feed roles with no stored answer, or whose prompt text changed since they
// were enriched. Newest postings come first, so a capped run spends its calls
// on the roles visitors see at the top of the feed.
export async function pendingEnrichment(db: Database, now = new Date()): Promise<PendingEnrichment[]> {
  const stored = new Map((await db.prepare('SELECT job_id,input_hash FROM job_enrichment').all<{ job_id: string; input_hash: string }>()).results.map(r => [r.job_id, r.input_hash]));
  const ids = SOURCES.map(s => s.id);
  const rows = await db.prepare(`SELECT * FROM jobs WHERE ${feedScopeSql('', now)} AND source_id IN (${ids.map(() => '?').join(',')})
    ORDER BY posted_at DESC, id`).bind(...ids).all<any>();
  const out: PendingEnrichment[] = [];
  for (const row of rows.results) {
    const job = hydrate(row);
    const input = enrichmentInput(job);
    const hash = inputHash(input);
    const known = stored.get(row.id);
    const oldPeriod = OLD_PERIOD_NAMES[job.payPeriod ?? ''];
    const oldHash = oldPeriod && known !== hash ? inputHash(enrichmentInput({ ...job, payPeriod: oldPeriod })) : null;
    if (known !== hash && known !== oldHash) out.push({ jobId: row.id, input, prompt: enrichmentPrompt(job), hash });
  }
  return out;
}

export interface EnrichmentProblem { jobId: string; problem: string }

// Checks every stored answer against the same rules parseEnrichment applies
// when it saves one, so a hand edit, a bad migration or a future code change
// cannot publish rows the readers would misread. A snapshot without the
// table has nothing to check and returns no problems.
export async function enrichmentProblems(db: Database): Promise<EnrichmentProblem[]> {
  const table = await db.prepare("SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='job_enrichment'").first();
  if (!table) return [];
  const rows = (await db.prepare(`SELECT e.*, j.id AS role FROM job_enrichment e LEFT JOIN jobs j ON j.id=e.job_id ORDER BY e.job_id`).all<any>()).results;
  const providers = Object.keys(ENRICHMENT_MODELS);
  const out: EnrichmentProblem[] = [];
  for (const r of rows) {
    const add = (problem: string) => out.push({ jobId: r.job_id, problem });
    if (r.role == null) add('no matching role');
    if (!/^[0-9a-f]{64}$/.test(r.input_hash ?? '')) add('input hash is not a sha256 hex digest');
    if (!providers.includes(r.provider)) add(`unknown provider ${JSON.stringify(r.provider)}`);
    if (!String(r.model ?? '').trim()) add('empty model name');
    let skills: unknown;
    try { skills = JSON.parse(r.skills); } catch { skills = undefined; }
    if (!Array.isArray(skills)) add('skills is not a JSON list');
    else if (skills.length > MAX_SKILLS || skills.some(s => typeof s !== 'string' || !s.trim() || s.length > 40)) add('skills list has empty, long or non-text entries or too many entries');
    if (!(SENIORITY as readonly string[]).includes(r.seniority)) add(`unknown seniority ${JSON.stringify(r.seniority)}`);
    if (!(REMOTE as readonly string[]).includes(r.remote)) add(`unknown remote label ${JSON.stringify(r.remote)}`);
    if (typeof r.normalized_title !== 'string' || r.normalized_title.length > 120) add('normalized title is missing or too long');
    for (const [name, value] of [['pay_min', r.pay_min], ['pay_max', r.pay_max]] as const) {
      if (value != null && !(typeof value === 'number' && value >= HOURLY_FLOOR && value <= HOURLY_CEILING)) add(`${name} is outside ${HOURLY_FLOOR} to ${HOURLY_CEILING} per hour`);
    }
    if (typeof r.pay_min === 'number' && typeof r.pay_max === 'number' && r.pay_min > r.pay_max) add('pay_min is above pay_max');
    if (Number.isNaN(Date.parse(r.enriched_at ?? ''))) add('enriched_at is not a date');
  }
  return out;
}

// Deletes answers whose role is no longer in the snapshot.
export async function pruneEnrichment(db: Database): Promise<number> {
  const { changes } = await db.prepare('DELETE FROM job_enrichment WHERE job_id NOT IN (SELECT id FROM jobs)').run();
  return changes;
}

// Free tier limits. Groq allows about 30 requests a minute on the default
// model and Gemini Flash Lite about 15, so one call every four seconds stays
// under both. Forty roles a run at twelve runs a day is under 500 calls, well
// inside either daily quota, and a backlog drains over a few refreshes.
export const ENRICH_DEFAULT_LIMIT = 40;
export const ENRICH_DEFAULT_DELAY_MS = 4000;
// After this many failures in a row the provider is treated as down for the
// rest of the run instead of burning the whole delay budget.
const MAX_CONSECUTIVE_FAILURES = 3;

export interface EnrichRunOptions {
  limit?: number;
  delayMs?: number;
  fetch?: Fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: Date;
  budget?: TokenBudget;
}

export interface EnrichRunResult {
  status: 'skipped' | 'done' | 'stopped' | 'error';
  pending: number;
  attempted: number;
  enriched: number;
  failed: number;
  providers: string[];
  // How often each provider failed and why, for example
  // {"groq: HTTP 429 rate_limit_exceeded": 2}. Left out when nothing failed.
  failures?: Record<string, number>;
  // Tokens each provider reported using in this run.
  tokens?: Partial<Record<ProviderName, number>>;
  error?: string;
}

function wholeNumber(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return value != null && value.trim() !== '' && Number.isInteger(n) && n >= 0 ? n : fallback;
}

// Run options from the environment, so the cap and delay can be tuned in
// the workflow without a code change.
export function runOptionsFromEnv(env: Record<string, string | undefined> = process.env): Pick<EnrichRunOptions, 'limit' | 'delayMs'> {
  return { limit: wholeNumber(env.ENRICH_MAX_PER_RUN, ENRICH_DEFAULT_LIMIT), delayMs: wholeNumber(env.ENRICH_DELAY_MS, ENRICH_DEFAULT_DELAY_MS) };
}

// Enriches up to `limit` pending roles, waiting `delayMs` between calls.
// It never throws. A missing key skips the run, a provider that keeps failing
// stops it early, and any other error is reported in the result, so the
// refresh always goes on to publish the snapshot.
export async function enrichPending(db: Database, providers: EnrichmentProvider[], options: EnrichRunOptions = {}): Promise<EnrichRunResult> {
  const result: EnrichRunResult = { status: 'skipped', pending: 0, attempted: 0, enriched: 0, failed: 0, providers: providers.map(p => `${p.name}:${p.model}`) };
  if (!providers.length) return result;
  const limit = options.limit ?? ENRICH_DEFAULT_LIMIT;
  const delayMs = options.delayMs ?? ENRICH_DEFAULT_DELAY_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const countFailure = (reason: string) => {
    result.failures ??= {};
    result.failures[reason] = (result.failures[reason] ?? 0) + 1;
  };
  const budget = options.budget ?? new TokenBudget(PROVIDER_LIMITS, Date.now, sleep);
  try {
    const pending = await pendingEnrichment(db, options.now);
    result.pending = pending.length;
    result.status = 'done';
    let failuresInRow = 0;
    for (const role of pending.slice(0, limit)) {
      if (result.attempted > 0 && delayMs > 0) await sleep(delayMs);
      result.attempted++;
      const answer = await requestEnrichment(providers, role.prompt, { fetch: options.fetch, onFailure: countFailure, sleep, budget });
      if (answer) {
        await saveEnrichment(db, role.jobId, role.hash, answer, options.now);
        result.enriched++;
        failuresInRow = 0;
      } else {
        result.failed++;
        if (++failuresInRow >= MAX_CONSECUTIVE_FAILURES) { result.status = 'stopped'; break; }
      }
    }
  } catch (error) {
    result.status = 'error';
    result.error = error instanceof Error ? error.message : String(error);
  }
  if (Object.keys(budget.used).length) result.tokens = { ...budget.used };
  return result;
}
