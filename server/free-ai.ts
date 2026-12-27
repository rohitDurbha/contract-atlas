// A JSON-only AI client for the source investigator that never spends money.
//
// OpenRouter comes first, and only models whose every listed price is exactly
// zero are used. Each request also carries a price ceiling of zero, so
// OpenRouter refuses to route it to a paid endpoint, and the key's recorded
// usage is read before the run and after every call. If that usage ever
// rises, OpenRouter is switched off for the rest of the run. When the free
// models are rate limited or out of daily requests, the client moves to
// Gemini on the repository's free-tier key.

type Fetch = typeof fetch;
export interface FreeAiEnv { OPENROUTER_API_KEY?: string; GEMINI_API_KEY?: string; GEMINI_MODEL?: string }
export interface FreeAiOptions { env: FreeAiEnv; fetch?: Fetch; log?: (line: string) => void; sleep?: (ms: number) => Promise<void> }
export interface AiAnswer { text: string; provider: 'openrouter' | 'gemini'; model: string }
interface OpenRouterModel { id: string; context: number; json: boolean }

const OPENROUTER = 'https://openrouter.ai/api/v1';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
// Stronger free models first when OpenRouter offers them. Anything else free
// follows, larger context first. The list only orders models, it never adds
// one that is not free.
const PREFERRED = [/deepseek.*(?:v3|r1|chat|v4)/i, /qwen3.*(?:coder|235b|max|480b)/i, /glm-5/i, /kimi/i, /gpt-oss-120b/i, /llama-4-maverick/i, /nemotron.*(?:super|ultra)/i, /gemma-4/i, /qwen/i, /llama/i];
const MAX_OPENROUTER_MODELS = 4;
export const DEFAULT_GEMINI_MODEL = 'gemini-3.1-flash-lite';

export class SpendDetected extends Error { override name = 'SpendDetected'; }

/** Free when every price OpenRouter lists for the model is zero. */
export function isFreeModel(model: { id?: unknown; pricing?: Record<string, unknown> }): boolean {
  if (typeof model.id !== 'string' || !model.id.endsWith(':free') || !model.pricing) return false;
  const prices = Object.values(model.pricing);
  return prices.length > 0 && prices.every(p => Number(p) === 0 && String(p).trim() !== '');
}

export function rankFreeModels(models: any[]): OpenRouterModel[] {
  const free = models.filter(isFreeModel).filter(m => Number(m.context_length) >= 32_000 && !/vision|image|audio|tts|embed|guard/i.test(m.id));
  const rank = (id: string) => { const i = PREFERRED.findIndex(p => p.test(id)); return i < 0 ? PREFERRED.length : i; };
  return free
    .map(m => ({ id: m.id as string, context: Number(m.context_length), json: Array.isArray(m.supported_parameters) && m.supported_parameters.includes('response_format') }))
    .sort((a, b) => rank(a.id) - rank(b.id) || b.context - a.context)
    .slice(0, MAX_OPENROUTER_MODELS);
}

/** Picks the strongest Flash model the Gemini key offers for generateContent. */
export function pickGeminiModel(models: any[], fallback = DEFAULT_GEMINI_MODEL): string {
  const usable = models
    .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map(m => String(m.name ?? '').replace(/^models\//, ''))
    .filter(n => /^gemini-[\d.]+-flash(?:-lite)?$/.test(n));
  const version = (n: string) => Number(/^gemini-([\d.]+)/.exec(n)?.[1].split('.').slice(0, 2).join('.') ?? 0);
  usable.sort((a, b) => version(b) - version(a) || Number(a.includes('lite')) - Number(b.includes('lite')));
  return usable[0] ?? fallback;
}

export function parseJsonAnswer(text: string): any {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try { return JSON.parse(cleaned); } catch { /* look for the object inside */ }
  const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The model did not answer with JSON.');
  return JSON.parse(cleaned.slice(start, end + 1));
}

export class FreeAi {
  private readonly env: FreeAiEnv;
  private readonly doFetch: Fetch;
  private readonly log: (line: string) => void;
  private readonly sleep: (ms: number) => Promise<void>;
  private models: OpenRouterModel[] = [];
  private baseline: number | null = null;
  private openRouterOff = false;
  private geminiModel: string | null = null;
  private geminiLite: string | null = null;
  readonly calls: { provider: string; model: string; ok: boolean; note?: string }[] = [];

  constructor(options: FreeAiOptions) {
    this.env = options.env;
    this.doFetch = options.fetch ?? fetch;
    this.log = options.log ?? (() => {});
    this.sleep = options.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
  }

  get available(): boolean { return !!this.env.OPENROUTER_API_KEY || !!this.env.GEMINI_API_KEY; }

  /** The key's recorded usage in dollars, or null when it cannot be read. */
  async openRouterUsage(): Promise<number | null> {
    const response = await this.doFetch(`${OPENROUTER}/key`, { headers: { Authorization: `Bearer ${this.env.OPENROUTER_API_KEY}` } });
    if (!response.ok) return null;
    const data = await response.json() as { data?: { usage?: unknown } };
    const usage = Number(data?.data?.usage);
    return Number.isFinite(usage) ? usage : null;
  }

  private async prepareOpenRouter(): Promise<void> {
    if (this.openRouterOff || this.models.length || !this.env.OPENROUTER_API_KEY) return;
    try {
      this.baseline = await this.openRouterUsage();
      // Without a usage reading there is no way to prove nothing was spent.
      if (this.baseline === null) { this.openRouterOff = true; this.log('OpenRouter usage could not be read, so OpenRouter is skipped.'); return; }
      const response = await this.doFetch(`${OPENROUTER}/models`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json() as { data?: any[] };
      this.models = rankFreeModels(data.data ?? []);
      this.log(`Free OpenRouter models: ${this.models.map(m => m.id).join(', ') || 'none'}.`);
      if (!this.models.length) this.openRouterOff = true;
    } catch (error) {
      this.openRouterOff = true;
      this.log(`OpenRouter model list failed (${(error as Error).message}), so OpenRouter is skipped.`);
    }
  }

  private async guardSpend(): Promise<void> {
    const usage = await this.openRouterUsage();
    if (usage === null || this.baseline === null) { this.openRouterOff = true; throw new SpendDetected('OpenRouter usage could not be confirmed after a call, so OpenRouter is switched off for this run.'); }
    if (usage > this.baseline + 1e-9) { this.openRouterOff = true; throw new SpendDetected(`OpenRouter usage rose from ${this.baseline} to ${usage}. OpenRouter is switched off for this run.`); }
  }

  private async callOpenRouter(model: OpenRouterModel, system: string, user: string, maxTokens: number): Promise<{ text?: string; retry: 'rate' | 'daily' | 'upstream' | 'other' | null; note?: string }> {
    const response = await this.doFetch(`${OPENROUTER}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(120_000),
      headers: { Authorization: `Bearer ${this.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json', 'X-Title': 'Contract Atlas source investigator' },
      body: JSON.stringify({
        model: model.id,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        temperature: 0,
        max_tokens: maxTokens,
        ...(model.json ? { response_format: { type: 'json_object' } } : {}),
        // A price ceiling of zero means OpenRouter may only use free endpoints.
        provider: { max_price: { prompt: 0, completion: 0, request: 0, image: 0 }, data_collection: 'allow' },
      }),
    });
    const raw = await response.text();
    if (response.status === 429) {
      // OpenRouter's own limits name the account allowance. Anything else is
      // the model's upstream provider throttling free traffic, which another
      // free model may not share.
      const kind = /per[- ]day|daily|free-models-per-day/i.test(raw) ? 'daily' : /upstream|provider|temporarily/i.test(raw) && !/free-models-per-min|limit_rpm/i.test(raw) ? 'upstream' : 'rate';
      return { retry: kind, note: `HTTP 429 ${raw.replace(/\s+/g, ' ').slice(0, 160)}` };
    }
    if (!response.ok) return { retry: 'other', note: `HTTP ${response.status} ${raw.slice(0, 160)}` };
    let data: any;
    try { data = JSON.parse(raw); } catch { return { retry: 'other', note: 'The answer was not JSON.' }; }
    if (Number(data?.usage?.cost) > 0) { this.openRouterOff = true; throw new SpendDetected(`OpenRouter reported a cost of ${data.usage.cost} for ${model.id}.`); }
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) return { retry: 'other', note: 'The model returned no text.' };
    return { text, retry: null };
  }

  private async prepareGemini(): Promise<void> {
    if (this.geminiModel || !this.env.GEMINI_API_KEY) return;
    if (this.env.GEMINI_MODEL?.trim()) { this.geminiModel = this.env.GEMINI_MODEL.trim(); return; }
    try {
      const response = await this.doFetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': this.env.GEMINI_API_KEY } });
      const data = response.ok ? await response.json() as { models?: any[] } : { models: [] };
      this.geminiModel = pickGeminiModel(data.models ?? []);
      this.geminiLite = pickGeminiModel((data.models ?? []).filter((m: any) => /flash-lite$/.test(String(m.name))), DEFAULT_GEMINI_MODEL);
    } catch { this.geminiModel = DEFAULT_GEMINI_MODEL; }
    this.log(`Gemini fallback model: ${this.geminiModel}.`);
  }

  private async callGemini(system: string, user: string, maxTokens: number): Promise<string> {
    await this.prepareGemini();
    let model = this.geminiModel!;
    for (let attempt = 0; attempt < 3; attempt++) {
      let response: Response;
      try {
      response = await this.doFetch(`${GEMINI}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        // Gemini thinks before answering, which can take a few minutes.
        signal: AbortSignal.timeout(240_000),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.env.GEMINI_API_KEY! },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0, maxOutputTokens: Math.max(maxTokens * 4, 16_000), responseMimeType: 'application/json' },
        }),
      });
      } catch (error) {
        // A model that thinks too long is swapped for the lighter Flash-Lite,
        // which answers within the time limit.
        if (!/timeout|abort/i.test((error as Error).message) && (error as Error).name !== 'TimeoutError') throw error;
        this.calls.push({ provider: 'gemini', model, ok: false, note: 'timed out' });
        const lite = this.geminiLite && this.geminiLite !== model ? this.geminiLite : null;
        this.log(`Gemini ${model} took too long${lite ? `, trying ${lite}` : ''}.`);
        if (!lite) throw error;
        model = lite;
        this.geminiModel = lite;
        continue;
      }
      if (response.status === 429 || response.status >= 500) {
        this.calls.push({ provider: 'gemini', model, ok: false, note: `HTTP ${response.status}` });
        await this.sleep(15_000 * (attempt + 1));
        continue;
      }
      if (!response.ok) throw new Error(`Gemini answered HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
      const data = await response.json() as any;
      const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
      this.calls.push({ provider: 'gemini', model, ok: !!text });
      if (text) return text;
    }
    throw new Error('Gemini stayed rate limited after three tries.');
  }

  /** Asks for a JSON answer, free models first, then Gemini. */
  async json(system: string, user: string, maxTokens = 4000): Promise<{ value: any; answer: AiAnswer }> {
    await this.prepareOpenRouter();
    let rateLimited = 0;
    for (const model of this.openRouterOff ? [] : this.models) {
      if (this.openRouterOff) break;
      let result;
      try { result = await this.callOpenRouter(model, system, user, maxTokens); }
      catch (error) { if (error instanceof SpendDetected) throw error; result = { retry: 'other' as const, note: (error as Error).message }; }
      await this.guardSpend();
      this.calls.push({ provider: 'openrouter', model: model.id, ok: !!result.text, note: result.note });
      if (!result.text) this.log(`OpenRouter ${model.id} did not answer: ${result.note ?? 'no reason given'}`);
      if (result.text) {
        try { return { value: parseJsonAnswer(result.text), answer: { text: result.text, provider: 'openrouter', model: model.id } }; }
        catch { this.calls[this.calls.length - 1].note = 'The answer was not valid JSON.'; continue; }
      }
      if (result.retry === 'daily') { this.log('OpenRouter free requests for today are used up, moving to Gemini.'); break; }
      if (result.retry === 'rate' && ++rateLimited >= 2) { this.log('The OpenRouter account allowance for free models is used up for this minute, moving to Gemini.'); break; }
      // Free models allow 20 requests a minute, so a short pause keeps the
      // next model from tripping the same limit.
      await this.sleep(3_500);
    }
    if (!this.openRouterOff && this.models.length) this.log('No free OpenRouter model answered this round, moving to Gemini.');
    if (!this.env.GEMINI_API_KEY) throw new Error('The free OpenRouter models did not answer and there is no Gemini key to fall back to.');
    let text = await this.callGemini(system, user, maxTokens);
    try { return { value: parseJsonAnswer(text), answer: { text, provider: 'gemini', model: this.geminiModel! } }; }
    catch {
      // One retry with a reminder, since a cut-off answer is usually a one-off.
      text = await this.callGemini(system, `${user}\n\nYour last answer was not complete, valid JSON. Answer again with one complete JSON object only, and keep it short.`, maxTokens);
      return { value: parseJsonAnswer(text), answer: { text, provider: 'gemini', model: this.geminiModel! } };
    }
  }

  /** Confirms at the end of a run that OpenRouter recorded no spending. */
  async confirmNoSpend(): Promise<{ checked: boolean; before: number | null; after: number | null }> {
    if (!this.env.OPENROUTER_API_KEY || this.baseline === null) return { checked: false, before: this.baseline, after: null };
    const after = await this.openRouterUsage();
    if (after !== null && after > this.baseline + 1e-9) throw new SpendDetected(`OpenRouter usage rose from ${this.baseline} to ${after} during this run.`);
    return { checked: after !== null, before: this.baseline, after };
  }
}
