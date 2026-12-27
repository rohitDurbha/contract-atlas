// Recipes describe how to read a job source that none of the built-in readers
// handle. The AI source investigator writes one once, after studying the page,
// and this module follows it on every refresh with no AI involved. A recipe is
// plain data, so it can never run code. Every request it makes must stay on
// the company's own site or a known job board, it may not carry keys or tokens
// taken from a page, and its roles go through the same contract filter as
// every other source.
import { load, type CheerioAPI } from 'cheerio/slim';
import type { Job } from '../src/types.js';
import type { SourceConfig } from './sources.js';
import { isContractRole } from './board-feed.js';
import { makeJob, money, workMode } from './normalize.js';
import { assertPublicUrl } from './safe-fetch.js';

export type { Recipe, RecipeFields, RecipePaging } from './recipe-rules.js';
export { allowedHost, endorsementOk, jobHost, normalizeRecipe, recipeProblems } from './recipe-rules.js';
import { MAX_PAGES, allowedHost, recipeProblems, type Recipe } from './recipe-rules.js';
export type Send = (request: { url: string; method: 'GET' | 'POST'; body?: string; mcp?: { tool: string; arguments: Record<string, unknown> } }) => Promise<string>;

// JSON paths look like data.jobs[] or hits.hits[]._source, and a field may
// list alternatives with |, such as title|name. [n] picks one entry.
function step(value: any, part: string): any {
  if (value == null) return undefined;
  const m = /^([^[\]]*)((?:\[\d*\])*)$/.exec(part);
  if (!m) return undefined;
  let v = m[1] ? value[m[1]] : value;
  for (const idx of m[2].match(/\[(\d*)\]/g) ?? []) {
    const n = idx.slice(1, -1);
    if (n === '') return Array.isArray(v) ? v : undefined;
    v = Array.isArray(v) ? v[Number(n)] : undefined;
  }
  return v;
}
export function readPath(value: unknown, path: string): any {
  for (const alt of path.split('|').map(p => p.trim()).filter(Boolean)) {
    let v: any = value;
    const parts = alt.split('.');
    for (let i = 0; i < parts.length && v !== undefined; i++) {
      v = step(v, parts[i]);
      // Paths that run through a list, such as hits.hits[]._source, map over it.
      if (Array.isArray(v) && /\[\]$/.test(parts[i]) && i < parts.length - 1) {
        const rest = parts.slice(i + 1).join('.');
        return v.map(item => readPath(item, rest)).filter(x => x !== undefined);
      }
    }
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function text(value: unknown): string {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return text(o.name ?? o.label ?? o.value ?? o.text ?? o.title ?? '');
  }
  return String(value).replace(/\s+/g, ' ').trim();
}

// For XML and HTML, a field is a CSS selector relative to the role, with
// @attr to read an attribute, such as "a.title@href". "." is the role itself.
function domField($: CheerioAPI, el: any, spec: string | undefined, html = false): string {
  if (!spec) return '';
  for (const alt of spec.split('|').map(s => s.trim()).filter(Boolean)) {
    const [sel, attr] = alt.split('@');
    const node = sel === '.' || sel === '' ? $(el) : $(el).find(sel).first();
    if (!node.length) continue;
    const value = attr ? node.attr(attr) : html ? node.html() : node.text();
    if (value && value.trim()) return value.trim();
  }
  return '';
}

interface RawRole { id: string; title: string; url: string; location: string; postedAt: string; employmentType: string; description: string; pay: string }

// Placeholders may name the recipe's own fields, such as {id}, or any value in
// the source's role record, such as {jobOrderId} or {location.slug}.
function fill(template: string, role: Record<string, string>, item?: unknown): string {
  return template.replace(/\{([\w.]+)\}/g, (_, k) => {
    const own = role[k];
    const value = own !== undefined && own !== '' ? own : item !== undefined ? text(readPath(item, k)) : '';
    return encodeURIComponent(value ?? '');
  });
}

/** Parses JSON, unwrapping data some APIs send as JSON inside a JSON string. */
export function parseJsonDeep(text: string): unknown {
  let value: unknown = JSON.parse(text);
  for (let i = 0; i < 2 && typeof value === 'string' && /^\s*[[{]/.test(value); i++) value = JSON.parse(value);
  return value;
}

export function rolesFrom(recipe: Recipe, body: string, base: string): { roles: RawRole[]; total: number | null } {
  const f = recipe.fields;
  const out: RawRole[] = [];
  let total: number | null = null;
  if (recipe.format === 'json' || recipe.format === 'mcp') {
    const data = parseJsonDeep(body);
    const items = readPath(data, recipe.items);
    if (recipe.paging?.totalPath) {
      const t = Number(readPath(data, recipe.paging.totalPath)?.value ?? readPath(data, recipe.paging.totalPath));
      if (Number.isFinite(t) && t >= 0) total = t;
    }
    for (const item of Array.isArray(items) ? items : []) {
      const get = (p?: string) => (p ? text(readPath(item, p)) : '');
      const role: RawRole = { id: get(f.id), title: get(f.title), url: get(f.url), location: get(f.location), postedAt: get(f.postedAt), employmentType: get(f.employmentType), description: f.description ? String(readPath(item, f.description) ?? '') : '', pay: get(f.pay) };
      if (!role.url && f.urlTemplate) role.url = fill(f.urlTemplate, role as unknown as Record<string, string>, item);
      out.push(role);
    }
  } else {
    const $ = load(body, recipe.format === 'xml' ? { xml: true } : {});
    $(recipe.items).each((_, el) => {
      out.push({ id: domField($, el, f.id), title: domField($, el, f.title), url: domField($, el, f.url), location: domField($, el, f.location), postedAt: domField($, el, f.postedAt), employmentType: domField($, el, f.employmentType), description: domField($, el, f.description, recipe.format === 'html'), pay: domField($, el, f.pay) });
    });
  }
  for (const r of out) {
    if (!r.url && f.urlTemplate) r.url = fill(f.urlTemplate, r as unknown as Record<string, string>);
    if (r.url) { try { r.url = new URL(r.url, base).href; } catch { r.url = ''; } }
    if (!r.id) r.id = r.url;
  }
  return { roles: out, total };
}

function date(value: string): string | null {
  if (!value) return null;
  const n = Number(value);
  const d = Number.isFinite(n) && n > 1e9 ? new Date(n > 1e12 ? n : n * 1000) : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
function payPeriod(textValue: string): string | null {
  return /hour|\/hr|per hr|hourly/i.test(textValue) ? 'hour' : /year|annual|\/yr|salary/i.test(textValue) ? 'year' : null;
}

export function recipeJob(source: SourceConfig, recipe: Recipe, r: RawRole, now: string): Job | null {
  if (!r.title || !r.url || !allowedHost(r.url, source.url)) return null;
  const employmentType = r.employmentType || (recipe.contract === 'request' ? 'Contract' : '');
  if (recipe.contract === 'fields' && !isContractRole({ title: r.title, employmentType })) return null;
  return makeJob(source, {
    sourceJobId: r.id.slice(0, 200),
    title: r.title,
    applyUrl: r.url,
    description: r.description,
    location: r.location,
    employmentType: employmentType || 'Contract',
    workMode: workMode(`${r.location} ${r.title}`),
    postedAt: date(r.postedAt),
    payMin: r.pay ? money(r.pay) : null,
    payPeriod: r.pay ? payPeriod(r.pay) : null,
  }, now);
}

function pageRequest(recipe: Recipe, n: number): Parameters<Send>[0] {
  const p = recipe.paging;
  const value = p ? (p.kind === 'page' ? p.start + n : p.start + n * p.size) : 0;
  const url = new URL(recipe.request.url);
  let body = recipe.request.body === undefined ? undefined : structuredClone(recipe.request.body) as any;
  if (p?.in === 'query') url.searchParams.set(p.param, String(value));
  const put = (target: any) => {
    const keys = p!.param.split('.');
    let at = target;
    for (const k of keys.slice(0, -1)) at = at[k] = at[k] && typeof at[k] === 'object' ? at[k] : {};
    at[keys[keys.length - 1]] = value;
    return target;
  };
  if (recipe.format === 'mcp') {
    const args = structuredClone(recipe.request.arguments ?? {}) as Record<string, unknown>;
    if (p?.in === 'arguments') put(args);
    return { url: url.href, method: 'POST', mcp: { tool: recipe.request.tool!, arguments: args } };
  }
  if (p?.in === 'body') body = put(body && typeof body === 'object' ? body : {});
  return { url: url.href, method: recipe.request.method, body: body === undefined ? undefined : JSON.stringify(body) };
}

export interface RecipeRead {
  jobs: Job[];
  /** Roles the source listed, before the contract filter. */
  listed: number;
  total: number | null;
  complete: boolean;
  /** Up to five raw roles, so the investigator can see what the recipe read. */
  sample: RawRole[];
  /** Job types seen on the roles, for the contract filter explanation. */
  types: string[];
  dropped: { noTitle: number; badLink: number; notContract: number };
  /** Roles whose link another role already used. */
  sharedLinks?: number;
  /** True when a later page returned the same roles as an earlier one. */
  repeated?: boolean;
}

/** Follows a recipe and returns its contract roles. */
export async function readRecipe(source: SourceConfig, recipe: Recipe, send: Send, now: string, pageLimit = MAX_PAGES): Promise<RecipeRead> {
  const problems = recipeProblems(recipe, source.url);
  if (problems.length) throw new Error(`The recipe is not allowed. ${problems.join(' ')}`);
  if (!allowedHost(recipe.request.url, source.url)) {
    // A job server on another host is used only while the company's own
    // llms.txt still names it.
    let llms = '';
    try { llms = await send({ url: recipe.endorsedBy!, method: 'GET' }); } catch { /* treated as not endorsed */ }
    if (!llms.includes(new URL(recipe.request.url).host)) throw new Error(`The company's llms.txt no longer names ${new URL(recipe.request.url).host}, so the recipe is not used.`);
  }
  const pages = recipe.paging ? Math.min(recipe.paging.maxPages, pageLimit) : 1;
  const raw: RawRole[] = [];
  let total: number | null = null;
  let complete = true;
  let repeated = false;
  const ids = new Set<string>();
  for (let n = 0; n < pages; n++) {
    const req = pageRequest(recipe, n);
    let body: string;
    try { body = await send(req); } catch (error) { if (n === 0) throw error; complete = false; break; }
    const page = rolesFrom(recipe, body, req.url);
    if (n === 0) total = page.total;
    // A page with nothing new means the paging value is not reaching the
    // source, so reading on would only repeat the first page.
    const fresh = page.roles.filter(r => !ids.has(r.id || r.url));
    if (n > 0 && page.roles.length && !fresh.length) { repeated = true; complete = false; break; }
    for (const r of page.roles) ids.add(r.id || r.url);
    raw.push(...page.roles);
    if (!recipe.paging || page.roles.length < recipe.paging.size || (total !== null && raw.length >= total)) break;
    if (n === pages - 1) complete = false;
  }
  if (total !== null && raw.length < total) complete = false;
  const seen = new Set<string>();
  const jobs: Job[] = [];
  const dropped = { noTitle: 0, badLink: 0, notContract: 0 };
  for (const r of raw) {
    const key = r.id || r.url;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (!r.title) { dropped.noTitle++; continue; }
    if (!r.url || !allowedHost(r.url, source.url)) { dropped.badLink++; continue; }
    const job = recipeJob(source, recipe, r, now);
    if (job) jobs.push(job); else dropped.notContract++;
  }
  const types = [...new Set(raw.map(r => r.employmentType).filter(Boolean))].slice(0, 12);
  const links = raw.map(r => r.url).filter(Boolean);
  const sharedLinks = links.length - new Set(links).size;
  return { jobs, listed: seen.size, total, complete, sample: raw.slice(0, 5), types, dropped, repeated, sharedLinks };
}

/** What is wrong with a recipe's output, empty when it can be saved. */
export function outputProblems(read: RecipeRead): string[] {
  const out: string[] = [];
  if (!read.listed) return ['The recipe read no roles at all. Check the request, the items path and that the response holds the job list.'];
  const { noTitle, badLink, notContract } = read.dropped;
  if (noTitle > read.listed / 5) out.push(`${noTitle} of ${read.listed} roles had no title, so fields.title points at the wrong value.`);
  if (badLink > read.listed / 5) out.push(`${badLink} of ${read.listed} roles had no usable link on the company's site or a known job board. Fix fields.url or fields.urlTemplate.`);
  if ((read.sharedLinks ?? 0) > read.listed / 5 || ((read.sharedLinks ?? 0) > 0 && read.listed <= 2)) out.push(`${read.sharedLinks} roles share a link with another role${read.jobs[0] ? `, such as ${read.jobs[0].applyUrl}` : ''}. Each role needs its own link, so fix fields.url or the placeholders in fields.urlTemplate.`);
  if (read.repeated) out.push(`The second page returned the same roles as the first, so paging.param does not reach the source. Point it at the exact value that moves through results, with a dotted path such as payload.page when it is nested.`);
  if (!read.jobs.length && notContract) out.push(`All ${notContract} roles were dropped as not contract work. Job types seen were: ${read.types.join(', ') || 'none'}. Map fields.employmentType to the field that names the placement type, or filter the request to contract roles and use contract "request".`);
  return out;
}

/** The refresh's collector for a recipe source. */
export async function recipeFeed(source: SourceConfig, now: string, send: Send) {
  if (!source.recipe) throw new Error('The source has no recipe.');
  const read = await readRecipe(source, source.recipe, send, now);
  const problems = outputProblems(read);
  if (problems.length && !read.jobs.length) throw new Error(`The saved recipe stopped working. ${problems[0]}`);
  return {
    jobs: read.jobs,
    status: 'healthy' as const,
    complete: read.complete,
    advertisedCount: read.total ?? read.listed,
    retrievedCount: read.listed,
    message: `AI-built recipe: ${read.jobs.length} contract roles from ${read.listed} listed roles${read.total !== null ? ` of ${read.total}` : ''}. ${read.complete ? 'Every page read.' : 'Coverage incomplete; previous listings retained.'}`,
  };
}

/** Sends recipe requests to public addresses only, with robots.txt honoured
 * for every host, and never with cookies or credentials. */
export function createRecipeSend(options: { fetch?: typeof fetch; robots?: (url: string) => Promise<boolean>; timeoutMs?: number } = {}): Send {
  const doFetch = options.fetch ?? fetch;
  const sessions = new Map<string, string>();
  const headers = (extra: Record<string, string> = {}) => ({ 'User-Agent': 'ContractAtlas/1.0 (public contract job aggregator)', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...extra });
  async function rpc(url: string, message: object, session?: string): Promise<{ data: any; session?: string }> {
    const response = await doFetch(url, { method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(options.timeoutMs ?? 30_000), headers: headers(session ? { 'mcp-session-id': session } : {}), body: JSON.stringify(message) });
    if (!response.ok && response.status !== 202) throw new Error(`The job server answered HTTP ${response.status}.`);
    const text = await response.text();
    const json = text.trim().startsWith('{') ? text : text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).find(l => l.startsWith('{')) ?? '';
    return { data: json ? JSON.parse(json) : null, session: response.headers.get('mcp-session-id') ?? session };
  }
  async function callTool(url: string, tool: string, args: Record<string, unknown>): Promise<string> {
    let session = sessions.get(url);
    if (!session) {
      const init = await rpc(url, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'contract-atlas', version: '1.0' } } });
      session = init.session;
      if (!session) throw new Error('The job server gave no session.');
      sessions.set(url, session);
      await rpc(url, { jsonrpc: '2.0', method: 'notifications/initialized' }, session).catch(() => undefined);
    }
    const result = await rpc(url, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } }, session);
    if (result.data?.error || result.data?.result?.isError) throw new Error(`The job server refused the call: ${JSON.stringify(result.data?.error ?? result.data?.result?.content ?? '').slice(0, 200)}`);
    const content = result.data?.result?.structuredContent ? JSON.stringify(result.data.result.structuredContent) : (result.data?.result?.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
    if (!content) throw new Error('The job server returned no results.');
    return content;
  }
  return async ({ url, method, body, mcp }) => {
    const target = await assertPublicUrl(url);
    if (mcp) return await callTool(target.href, mcp.tool, mcp.arguments);
    if (options.robots && !(await options.robots(target.href))) throw new Error(`robots.txt on ${target.hostname} does not allow reading ${target.pathname}.`);
    const response = await doFetch(target.href, {
      method,
      redirect: 'follow',
      credentials: 'omit',
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      headers: { 'User-Agent': 'ContractAtlas/1.0 (public contract job aggregator)', Accept: 'application/json, application/xml, text/xml, text/html;q=0.9', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body,
    });
    if (!response.ok) throw new Error(`The source answered HTTP ${response.status}.`);
    if (response.url && new URL(response.url).hostname !== target.hostname && !allowedHost(response.url, url)) throw new Error('The source redirected to another site.');
    const text = await response.text();
    if (text.length > 8_000_000) throw new Error('The response exceeded the collection size limit.');
    return text;
  };
}

/** Lists the tools of a public MCP job server, for the investigator's evidence. */
export async function listMcpTools(url: string, doFetch: typeof fetch = fetch): Promise<{ name: string; description: string; inputSchema: unknown }[]> {
  const target = await assertPublicUrl(url);
  const post = async (message: object, session?: string) => {
    const response = await doFetch(target.href, { method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30_000), headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}) }, body: JSON.stringify(message) });
    const text = await response.text();
    const json = text.trim().startsWith('{') ? text : text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).find(l => l.startsWith('{')) ?? '';
    return { data: json ? JSON.parse(json) : null, session: response.headers.get('mcp-session-id') ?? session };
  };
  const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'contract-atlas', version: '1.0' } } });
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, init.session).catch(() => undefined);
  const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, init.session);
  return (list.data?.result?.tools ?? []).map((t: any) => ({ name: String(t.name), description: String(t.description ?? '').slice(0, 300), inputSchema: t.inputSchema }));
}
