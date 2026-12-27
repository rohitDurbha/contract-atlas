import { describe, expect, it } from 'vitest';
import { allowedHost, outputProblems, readPath, readRecipe, recipeFeed, recipeProblems, type Recipe, type Send } from '../server/recipe';
import { addedSourceConfig, type SourceConfig } from '../server/sources';
import { FreeAi, SpendDetected, isFreeModel, parseJsonAnswer, pickGeminiModel, rankFreeModels } from '../server/free-ai';
import { investigate, jsonLists, summarizeEvidence, type Evidence } from '../server/investigator';
import { repairsDue } from '../scripts/request-repairs';
import { canInvestigate } from '../src/addSource';

const now = '2026-12-27T02:00:00.000Z';
const page = 'https://acme-staffing.com/jobs';
const jsonRecipe: Recipe = {
  format: 'json',
  request: { url: 'https://acme-staffing.com/api/jobs?size=2', method: 'GET' },
  paging: { param: 'from', in: 'query', kind: 'offset', start: 0, size: 2, maxPages: 5, totalPath: 'meta.total' },
  items: 'data.jobs[]',
  fields: { id: 'id', title: 'title|name', urlTemplate: 'https://acme-staffing.com/jobs/{id}', location: 'location.city', postedAt: 'posted', employmentType: 'type.label', description: 'body' },
  contract: 'fields',
};
const source = (recipe: Recipe): SourceConfig => ({ id: 'acme', company: 'Acme Staffing', provider: 'Recipe', url: page, country: 'US', contractOnly: true, recipe });
const role = (id: number, type = 'Contract') => ({ id, title: `Data Engineer ${id}`, location: { city: 'Austin, TX' }, posted: '2026-12-20T10:00:00Z', type: { label: type }, body: '<p>Build reliable pipelines for analytics teams over a six month contract.</p>' });

function fakeSend(pages: Record<string, unknown>): { send: Send; calls: Parameters<Send>[0][] } {
  const calls: Parameters<Send>[0][] = [];
  return {
    calls,
    send: async req => {
      calls.push(req);
      const key = req.mcp ? `mcp:${JSON.stringify(req.mcp.arguments)}` : req.url;
      if (!(key in pages)) throw new Error(`HTTP 404 for ${key}`);
      const v = pages[key];
      return typeof v === 'string' ? v : JSON.stringify(v);
    },
  };
}

describe('recipe rules', () => {
  it('accepts a recipe that stays on the company site', () => {
    expect(recipeProblems(jsonRecipe, page)).toEqual([]);
    expect(allowedHost('https://careers.acme-staffing.com/x', page)).toBe(true);
    expect(allowedHost('https://boards.greenhouse.io/acme', page)).toBe(true);
    expect(allowedHost('https://evil.example/jobs', page)).toBe(false);
    expect(allowedHost('http://acme-staffing.com/jobs', page)).toBe(false);
  });

  it('refuses other sites, keys from pages and unfiltered contract claims', () => {
    expect(recipeProblems({ ...jsonRecipe, request: { url: 'https://abc.us-east-2.aws.elastic-cloud.com/jobs/_search', method: 'POST', body: {} } }, page).join(' ')).toMatch(/company's own site/);
    expect(recipeProblems({ ...jsonRecipe, request: { url: 'https://acme-staffing.com/api/jobs?api_key=123', method: 'GET' } }, page).join(' ')).toMatch(/credential/);
    expect(recipeProblems({ ...jsonRecipe, request: { url: 'https://acme-staffing.com/api/jobs', method: 'POST', body: { query: {}, auth: { token: 'x' } } } }, page).join(' ')).toMatch(/credential/);
    expect(recipeProblems({ ...jsonRecipe, contract: 'request' }, page).join(' ')).toMatch(/visibly filters/);
    expect(recipeProblems({ ...jsonRecipe, contract: 'request', request: { url: 'https://acme-staffing.com/api/jobs?type=contract', method: 'GET' } }, page)).toEqual([]);
    expect(recipeProblems({ ...jsonRecipe, fields: { title: 'title' } }, page).join(' ')).toMatch(/fields.url or fields.urlTemplate/);
    expect(recipeProblems({ ...jsonRecipe, paging: { ...jsonRecipe.paging!, maxPages: 500 } }, page).join(' ')).toMatch(/maxPages/);
  });

  it('allows a job server on another host only when the company llms.txt is named', () => {
    const mcp: Recipe = { format: 'mcp', request: { url: 'https://jobs.mcp.example.com/mcp', method: 'POST', tool: 'jobs_search_postings', arguments: { placementType: 'Temporary' } }, items: 'postings[]', fields: { title: 'jobTitle', url: 'url' }, contract: 'request' };
    expect(recipeProblems(mcp, page).join(' ')).toMatch(/llms.txt/);
    expect(recipeProblems({ ...mcp, endorsedBy: 'https://acme-staffing.com/llms.txt' }, page)).toEqual([]);
    expect(recipeProblems({ ...mcp, endorsedBy: 'https://other.com/llms.txt' }, page).join(' ')).toMatch(/llms.txt/);
    expect(recipeProblems({ ...mcp, endorsedBy: 'https://acme-staffing.com/llms.txt', request: { ...mcp.request, tool: 'jobs_apply_to_posting' } }, page).join(' ')).toMatch(/only call tools that read/);
  });

  it('reads paths with lists and alternatives', () => {
    const data = { hits: { hits: [{ _source: { t: 'A' } }, { _source: { t: 'B' } }] }, a: { name: 'N' } };
    expect(readPath(data, 'hits.hits[]._source')).toEqual([{ t: 'A' }, { t: 'B' }]);
    expect(readPath(data, 'a.title|a.name')).toBe('N');
    expect(readPath(data, 'hits.hits[1]._source.t')).toBe('B');
    expect(jsonLists(data).map(l => l.path)).toContain('hits.hits[]');
  });
});

describe('following a recipe', () => {
  it('pages through a JSON API and keeps contract roles only', async () => {
    const { send, calls } = fakeSend({
      'https://acme-staffing.com/api/jobs?size=2&from=0': { meta: { total: 3 }, data: { jobs: [role(1), role(2, 'Permanent')] } },
      'https://acme-staffing.com/api/jobs?size=2&from=2': { meta: { total: 3 }, data: { jobs: [role(3, 'Temp to Hire')] } },
    });
    const read = await readRecipe(source(jsonRecipe), jsonRecipe, send, now);
    expect(calls).toHaveLength(2);
    expect(read).toMatchObject({ listed: 3, total: 3, complete: true });
    expect(read.jobs.map(j => j.title)).toEqual(['Data Engineer 1', 'Data Engineer 3']);
    expect(read.jobs[0]).toMatchObject({ applyUrl: 'https://acme-staffing.com/jobs/1', location: 'Austin, TX', employmentType: 'Contract', postedAt: '2026-12-20T10:00:00.000Z', provider: 'Recipe' });
    expect(read.dropped.notContract).toBe(1);
  });

  it('reads roles from HTML and XML with selectors', async () => {
    const html: Recipe = { format: 'html', request: { url: page, method: 'GET' }, items: 'li.job', fields: { title: 'a', url: 'a@href', location: '.loc', employmentType: '.type' }, contract: 'fields' };
    const xml: Recipe = { format: 'xml', request: { url: 'https://acme-staffing.com/feed.xml', method: 'GET' }, items: 'job', fields: { title: 'title', url: 'link', employmentType: 'jobtype' }, contract: 'fields' };
    const { send } = fakeSend({
      [page]: '<ul><li class="job"><a href="/jobs/9">QA Analyst</a><span class="loc">Remote</span><span class="type">Contract</span></li><li class="job"><a href="https://evil.example/x">Phish</a><span class="type">Contract</span></li></ul>',
      'https://acme-staffing.com/feed.xml': '<jobs><job><title>Cloud Engineer</title><link>https://acme-staffing.com/jobs/7</link><jobtype>Temporary</jobtype></job></jobs>',
    });
    const h = await readRecipe(source(html), html, send, now);
    expect(h.jobs.map(j => [j.title, j.applyUrl, j.workMode])).toEqual([['QA Analyst', 'https://acme-staffing.com/jobs/9', 'Remote']]);
    expect(h.dropped.badLink).toBe(1);
    const x = await readRecipe(source(xml), xml, send, now);
    expect(x.jobs.map(j => j.title)).toEqual(['Cloud Engineer']);
  });

  it('calls a job server tool and checks the llms.txt endorsement each time', async () => {
    const mcp: Recipe = { format: 'mcp', request: { url: 'https://jobs.mcp.example.com/mcp', method: 'POST', tool: 'jobs_search_postings', arguments: { placementType: 'Temporary', limit: 2 } }, endorsedBy: 'https://acme-staffing.com/llms.txt', paging: { param: 'offset', in: 'arguments', kind: 'offset', start: 0, size: 2, maxPages: 3, totalPath: 'totalCount' }, items: 'postings[]', fields: { id: 'jobPostingId', title: 'jobTitle', url: 'url', employmentType: 'placementType' }, contract: 'request' };
    const posting = (id: number) => ({ jobPostingId: id, jobTitle: `Designer ${id}`, url: `https://acme-staffing.com/find-work/${id}`, placementType: 'Temporary' });
    const pages = {
      'https://acme-staffing.com/llms.txt': '- [Job server](https://jobs.mcp.example.com/mcp)',
      [`mcp:${JSON.stringify({ placementType: 'Temporary', limit: 2, offset: 0 })}`]: { totalCount: 3, postings: [posting(1), posting(2)] },
      [`mcp:${JSON.stringify({ placementType: 'Temporary', limit: 2, offset: 2 })}`]: { totalCount: 3, postings: [posting(3)] },
    };
    const read = await readRecipe(source(mcp), mcp, fakeSend(pages).send, now);
    expect(read.jobs.map(j => j.title)).toEqual(['Designer 1', 'Designer 2', 'Designer 3']);
    expect(read.complete).toBe(true);
    await expect(readRecipe(source(mcp), mcp, fakeSend({ ...pages, 'https://acme-staffing.com/llms.txt': '# nothing here' }).send, now)).rejects.toThrow(/no longer names/);
  });

  it('fills link templates from the source record and rejects shared links', async () => {
    const r: Recipe = { format: 'json', request: { url: 'https://acme-staffing.com/api/jobs?type=contract', method: 'GET' }, items: 'hits[]', fields: { title: 'title', urlTemplate: 'https://acme-staffing.com/jobs/details/{jobOrderId}/' }, contract: 'request' };
    const body = JSON.stringify({ hits: [{ jobOrderId: 11, title: 'A' }, { jobOrderId: 12, title: 'B' }] });
    const read = await readRecipe(source(r), r, async () => body, now);
    expect(read.jobs.map(j => j.applyUrl)).toEqual(['https://acme-staffing.com/jobs/details/11/', 'https://acme-staffing.com/jobs/details/12/']);
    const broken = { ...r, fields: { ...r.fields, urlTemplate: 'https://acme-staffing.com/jobs/details/{missing}/' } };
    const bad = await readRecipe(source(broken), broken, async () => body, now);
    expect(outputProblems(bad).join(' ')).toMatch(/share a link/);
  });

  it('finds a nested paging value and notices pages that repeat', async () => {
    const { normalizeRecipe } = await import('../server/recipe');
    const base: Recipe = { format: 'json', request: { url: 'https://acme-staffing.com/api/search', method: 'POST', body: { payload: { page: 0, type: ['Any'] } } }, paging: { param: 'page', in: 'body', kind: 'page', start: 0, size: 2, maxPages: 5 }, items: 'hits[]', fields: { id: 'id', title: 'title', urlTemplate: 'https://acme-staffing.com/jobs/{id}' }, contract: 'request' };
    expect(normalizeRecipe(base).paging!.param).toBe('payload.page');
    const same = JSON.stringify({ hits: [{ id: 1, title: 'A' }, { id: 2, title: 'B' }] });
    const send: Send = async () => same;
    const stuck = { ...base, paging: { ...base.paging!, param: 'nowhere' }, request: { ...base.request, url: 'https://acme-staffing.com/api/search?type=contract' } };
    const read = await readRecipe(source(stuck), stuck, send, now);
    expect(read).toMatchObject({ repeated: true, complete: false, listed: 2 });
    expect(outputProblems(read).join(' ')).toMatch(/same roles as the first/);
  });

  it('unwraps APIs that send JSON inside a JSON string', async () => {
    const post: Recipe = { format: 'json', request: { url: 'https://acme-staffing.com/wp-admin/admin-ajax.php?action=get_jobs', method: 'POST', body: { payload: { type: ['Contract'], page: 0 } } }, items: 'hits[]', fields: { id: 'jobOrderId', title: 'title', urlTemplate: 'https://acme-staffing.com/jobs/details/{id}/', employmentType: 'type' }, contract: 'fields' };
    const inner = JSON.stringify({ hits: [{ jobOrderId: 5, title: 'ETL Developer', type: 'Contract' }] });
    const read = await readRecipe(source(post), post, fakeSend({ 'https://acme-staffing.com/wp-admin/admin-ajax.php?action=get_jobs': JSON.stringify(inner) }).send, now);
    expect(read.jobs.map(j => [j.title, j.applyUrl])).toEqual([['ETL Developer', 'https://acme-staffing.com/jobs/details/5/']]);
    const text = summarizeEvidence({ pageUrl: page, finalUrl: page, title: 'Jobs', text: '', links: [], responses: [{ url: 'https://acme-staffing.com/wp-admin/admin-ajax.php?action=get_jobs', method: 'POST', status: 200, contentType: 'application/json', usedAuth: false, body: JSON.stringify(inner) }] });
    expect(text).toContain('list at "hits[]"');
  });

  it('explains what is wrong with an empty or unfiltered result', async () => {
    const empty = await readRecipe(source(jsonRecipe), { ...jsonRecipe, paging: undefined }, fakeSend({ 'https://acme-staffing.com/api/jobs?size=2': { data: { jobs: [] } } }).send, now);
    expect(outputProblems(empty)[0]).toMatch(/no roles at all/);
    const perm = await readRecipe(source(jsonRecipe), { ...jsonRecipe, paging: undefined }, fakeSend({ 'https://acme-staffing.com/api/jobs?size=2': { data: { jobs: [role(1, 'Permanent')] } } }).send, now);
    expect(outputProblems(perm)[0]).toMatch(/not contract work. Job types seen were: Permanent/);
  });

  it('fails the refresh collection loudly when a saved recipe returns nothing', async () => {
    await expect(recipeFeed(source({ ...jsonRecipe, paging: undefined }), now, fakeSend({ 'https://acme-staffing.com/api/jobs?size=2': { data: {} } }).send)).rejects.toThrow(/stopped working/);
  });

  it('loads only valid recipe entries from added-sources.json', () => {
    const entry = { id: 'acme', company: 'Acme Staffing', provider: 'Recipe', url: page, country: 'US', recipe: jsonRecipe, addedAt: now };
    expect(addedSourceConfig(entry)).toMatchObject({ provider: 'Recipe', recipe: jsonRecipe });
    expect(addedSourceConfig({ ...entry, recipe: undefined })).toBeNull();
    expect(addedSourceConfig({ ...entry, recipe: { ...jsonRecipe, request: { url: 'https://evil.example/api', method: 'GET' } } })).toBeNull();
  });
});

describe('free-only AI client', () => {
  const models = [
    { id: 'deepseek/deepseek-chat-v3:free', context_length: 128000, pricing: { prompt: '0', completion: '0', request: '0', image: '0' }, supported_parameters: ['response_format'] },
    { id: 'qwen/qwen3-coder:free', context_length: 262000, pricing: { prompt: '0', completion: '0' } },
    { id: 'openai/gpt-5:free', context_length: 400000, pricing: { prompt: '0.000001', completion: '0' } },
    { id: 'anthropic/some-model', context_length: 200000, pricing: { prompt: '0', completion: '0' } },
    { id: 'tiny/model:free', context_length: 8000, pricing: { prompt: '0', completion: '0' } },
  ];

  it('uses only models whose every price is zero', () => {
    expect(isFreeModel(models[0])).toBe(true);
    expect(isFreeModel(models[2])).toBe(false);
    expect(isFreeModel(models[3])).toBe(false);
    expect(isFreeModel({ id: 'x:free', pricing: { prompt: '', completion: '0' } })).toBe(false);
    expect(rankFreeModels(models).map(m => m.id)).toEqual(['deepseek/deepseek-chat-v3:free', 'qwen/qwen3-coder:free']);
  });

  it('picks a Gemini Flash model and parses fenced JSON', () => {
    const list = ['gemini-2.5-flash', 'gemini-3.1-flash-lite', 'gemini-3.1-flash', 'gemini-3.1-pro', 'gemini-3.1-flash-image'].map(n => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] }));
    expect(pickGeminiModel(list)).toBe('gemini-3.1-flash');
    expect(parseJsonAnswer('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonAnswer('Sure! {"b":2} done')).toEqual({ b: 2 });
  });

  function server(options: { chat: (body: any, n: number) => Response; usage?: number[]; gemini?: () => Response }) {
    const usage = [...(options.usage ?? [])];
    const bodies: any[] = [];
    let chats = 0, geminiCalls = 0;
    const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/key')) return Response.json({ data: { usage: usage.length > 1 ? usage.shift() : usage[0] ?? 0 } });
      if (url.endsWith('/api/v1/models')) return Response.json({ data: models });
      if (url.endsWith('/chat/completions')) { const b = JSON.parse(String(init?.body)); bodies.push(b); return options.chat(b, chats++); }
      if (url.includes('generativelanguage') && url.includes('/models?')) return Response.json({ models: [{ name: 'models/gemini-3.1-flash', supportedGenerationMethods: ['generateContent'] }] });
      if (url.includes('generativelanguage')) { geminiCalls++; return options.gemini ? options.gemini() : Response.json({ candidates: [{ content: { parts: [{ text: '{"from":"gemini"}' }] } }] }); }
      throw new Error(`unexpected ${url}`);
    }) as typeof fetch;
    return { doFetch, bodies, counts: () => ({ chats, geminiCalls }) };
  }
  const env = { OPENROUTER_API_KEY: 'or-key', GEMINI_API_KEY: 'g-key' };
  const quiet = { sleep: async () => {} };

  it('sends a zero price ceiling and never names a paid model', async () => {
    const s = server({ chat: () => Response.json({ choices: [{ message: { content: '{"ok":true}' } }], usage: { cost: 0 } }) });
    const ai = new FreeAi({ env, fetch: s.doFetch, ...quiet });
    const { value, answer } = await ai.json('system', 'user');
    expect(value).toEqual({ ok: true });
    expect(answer).toMatchObject({ provider: 'openrouter', model: 'deepseek/deepseek-chat-v3:free' });
    expect(s.bodies[0].provider.max_price).toEqual({ prompt: 0, completion: 0, request: 0, image: 0 });
    expect(s.bodies[0].models).toBeUndefined();
    expect(s.bodies.every(b => b.model.endsWith(':free'))).toBe(true);
    expect(await ai.confirmNoSpend()).toMatchObject({ checked: true, before: 0, after: 0 });
  });

  it('stops using OpenRouter the moment its usage rises', async () => {
    const s = server({ chat: () => Response.json({ choices: [{ message: { content: '{"ok":true}' } }] }), usage: [5, 5.01] });
    const ai = new FreeAi({ env, fetch: s.doFetch, ...quiet });
    await expect(ai.json('system', 'user')).rejects.toBeInstanceOf(SpendDetected);
  });

  it('moves to Gemini after two rate limits or a used-up daily allowance', async () => {
    let s = server({ chat: () => new Response('{"error":"Rate limit exceeded: limit_rpm/20"}', { status: 429 }) });
    let ai = new FreeAi({ env, fetch: s.doFetch, ...quiet });
    expect((await ai.json('system', 'user')).answer).toMatchObject({ provider: 'gemini', model: 'gemini-3.1-flash' });
    expect(s.counts()).toEqual({ chats: 2, geminiCalls: 1 });
    s = server({ chat: () => new Response('{"error":"Rate limit exceeded: free-models-per-day"}', { status: 429 }) });
    ai = new FreeAi({ env, fetch: s.doFetch, ...quiet });
    expect((await ai.json('system', 'user')).answer.provider).toBe('gemini');
    expect(s.counts().chats).toBe(1);
  });

  it('tries every free model when providers throttle upstream, and logs why', async () => {
    const lines: string[] = [];
    const s = server({ chat: () => new Response('{"error":{"message":"z-ai/glm is temporarily rate-limited upstream. Please retry shortly"}}', { status: 429 }) });
    const ai = new FreeAi({ env, fetch: s.doFetch, log: l => lines.push(l), ...quiet });
    expect((await ai.json('system', 'user')).answer.provider).toBe('gemini');
    expect(s.counts().chats).toBe(2);
    expect(lines.join(' ')).toMatch(/did not answer: HTTP 429 .*upstream/);
  });

  it('swaps a Gemini model that times out for Flash-Lite', async () => {
    let geminiCalls = 0;
    const doFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/models?')) return Response.json({ models: ['gemini-3.1-flash', 'gemini-3.1-flash-lite'].map(n => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) });
      if (url.includes('gemini-3.1-flash-lite:generateContent')) return Response.json({ candidates: [{ content: { parts: [{ text: '{"lite":true}' }] } }] });
      if (url.includes('generateContent')) { geminiCalls++; throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); }
      throw new Error(`unexpected ${url}`);
    }) as typeof fetch;
    const ai = new FreeAi({ env: { GEMINI_API_KEY: 'g' }, fetch: doFetch, ...quiet });
    expect(await ai.json('s', 'u')).toMatchObject({ value: { lite: true }, answer: { model: 'gemini-3.1-flash-lite' } });
    expect(geminiCalls).toBe(1);
  });

  it('skips OpenRouter when its usage cannot be read', async () => {
    const doFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/key')) return new Response('nope', { status: 401 });
      if (url.includes('/models?')) return Response.json({ models: [] });
      if (url.includes('generativelanguage')) return Response.json({ candidates: [{ content: { parts: [{ text: '{"g":1}' }] } }] });
      throw new Error(`OpenRouter should not be called: ${url}`);
    }) as typeof fetch;
    const ai = new FreeAi({ env, fetch: doFetch, ...quiet });
    expect((await ai.json('s', 'u')).value).toEqual({ g: 1 });
  });
});

describe('the AI source investigator', () => {
  const evidence: Evidence = {
    pageUrl: page, finalUrl: page, title: 'Open roles | Temp & Contract | Acme Staffing', text: 'Data Engineer 1 Austin',
    links: [{ href: 'https://acme-staffing.com/jobs/1', text: 'Data Engineer 1' }],
    responses: [
      { url: 'https://acme-staffing.com/api/jobs?size=2', method: 'GET', status: 200, contentType: 'application/json', usedAuth: false, body: JSON.stringify({ meta: { total: 1 }, data: { jobs: [role(1)] } }) },
      { url: 'https://search.vendor-cloud.com/jobs/_search', method: 'POST', status: 200, contentType: 'application/json', usedAuth: true, body: JSON.stringify({ hits: { hits: [{ _source: { title: 'x', location: 'y' } }] } }) },
    ],
  };
  const working = { ...jsonRecipe, paging: undefined };
  const pages = { 'https://acme-staffing.com/api/jobs?size=2': { meta: { total: 1 }, data: { jobs: [role(1)] } }, 'https://acme-staffing.com/jobs/1': '<html>ok</html>' };

  it('shows usable responses and flags keyed ones it may not use', () => {
    const text = summarizeEvidence(evidence);
    expect(text).toContain('list at "data.jobs[]" with 1 entries');
    expect(text).toMatch(/may not be used[\s\S]*vendor-cloud\.com.*Authorization/);
  });

  it('feeds problems back until a recipe checks out, then returns a source', async () => {
    const answers = [{ recipe: { ...working, items: 'wrong[]' } }, { recipe: working, reason: 'Reads the public jobs API.' }];
    const prompts: string[] = [];
    const ai = { json: async (_s: string, u: string) => { prompts.push(u); return { value: answers.shift(), answer: { provider: 'openrouter', model: 'm:free' } }; } };
    const r = await investigate({ url: page }, { capture: async () => evidence, ai, send: fakeSend(pages).send, now, existing: [] });
    expect(r.ok).toBe(true);
    expect(prompts[1]).toContain('read no roles at all');
    expect(r.source).toMatchObject({ id: 'acme-staffing', company: 'Acme Staffing', provider: 'Recipe', url: page, recipe: { items: 'data.jobs[]', notes: 'Reads the public jobs API.' } });
  });

  it('stops when the AI says the roles cannot be read under the rules', async () => {
    const ai = { json: async () => ({ value: { impossible: 'The roles come from a keyed search service on another site.' }, answer: { provider: 'gemini', model: 'g' } }) };
    const r = await investigate({ url: page }, { capture: async () => evidence, ai, send: fakeSend(pages).send, now, existing: [] });
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toMatch(/keyed search service/);
  });

  it('rejects a recipe whose role links do not open', async () => {
    const ai = { json: async () => ({ value: { recipe: working }, answer: { provider: 'openrouter', model: 'm:free' } }) };
    const r = await investigate({ url: page }, { capture: async () => evidence, ai, send: fakeSend({ 'https://acme-staffing.com/api/jobs?size=2': pages['https://acme-staffing.com/api/jobs?size=2'] }).send, now, existing: [], rounds: 2 });
    expect(r.ok).toBe(false);
    expect(r.steps.join(' ')).toMatch(/role links opened/);
  });
});

describe('investigator pacing and naming', () => {
  const evidence: Evidence = { pageUrl: page, finalUrl: page, title: 'Explore Jobs | Acme Staffing', text: '', links: [], responses: [] };
  it('waits out rate limits without using up rounds', async () => {
    let calls = 0; const waits: number[] = [];
    const ai = { json: async () => { calls++; if (calls <= 2) throw new Error('Gemini stayed rate limited after three tries.'); return { value: { impossible: 'Needs a sign-in.' }, answer: { provider: 'gemini', model: 'g' } }; } };
    const r = await investigate({ url: page }, { capture: async () => evidence, ai, send: async () => '', now, existing: [], rounds: 1, sleep: async ms => { waits.push(ms); } });
    expect(waits).toEqual([60_000, 60_000]);
    expect(r.message).toMatch(/Needs a sign-in/);
  });
  it('names the source after the brand, not the listing words', async () => {
    const { brandName } = await import('../server/source-probe');
    expect(brandName('Explore Jobs | Aquent')).toBe('Aquent');
    expect(brandName('Current Openings - Globex')).toBe('Globex');
    expect(brandName('Jobs Done Right | Initech')).toBe('Jobs Done Right');
  });
  it('reads Temp to Perm and Project placements as contract work', async () => {
    const { isContractRole } = await import('../server/board-feed');
    expect(['TempToPerm', 'Project', 'Temp-to-Hire'].map(t => isContractRole({ title: 'Designer', employmentType: t }))).toEqual([true, true, true]);
    expect(['Permanent', 'Project Manager', 'Full Time'].map(t => isContractRole({ title: 'Designer', employmentType: t }))).toEqual([false, false, false]);
  });
});

describe('repairs and the form', () => {
  const entry = (id: string, extra: Record<string, string> = {}) => ({ id, company: id, provider: 'Recipe' as const, url: page, country: 'US', addedAt: '2026-12-01T00:00:00Z', ...extra });
  it('repairs failing recipe sources at most twice per refresh and once a day', () => {
    const t = Date.parse(now);
    const due = repairsDue([entry('a'), entry('b', { repairedAt: '2026-12-26T20:00:00Z' }), entry('c'), entry('d'), entry('e', { addedAt: '2026-12-27T01:00:00Z' })], new Set(['a', 'b', 'c', 'd', 'e']), t);
    expect(due.map(e => e.id)).toEqual(['a', 'c']);
  });
  it('offers the investigator only for links it may try', () => {
    expect(canInvestigate({ ok: false, checks: [{ name: 'Job listing found', ok: false, detail: '' }] })).toBe(true);
    expect(canInvestigate({ ok: false, checks: [{ name: 'Allowed by robots.txt', ok: false, detail: '' }] })).toBe(false);
    expect(canInvestigate({ ok: false, checks: [{ name: 'Not already a source', ok: false, detail: '' }] })).toBe(false);
    expect(canInvestigate({ ok: true, checks: [] })).toBe(false);
  });
});
