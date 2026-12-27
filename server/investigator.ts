// The AI source investigator. When no built-in reader can handle a link, the
// Add source workflow opens it in a headless browser and records what the page
// loads. This module condenses that evidence, asks a free model to write a
// recipe for reading the roles, runs the recipe for real, and sends any
// problems back to the model for up to four rounds. Only a recipe whose roles
// check out is saved, and from then on the refresh follows it with no AI.
import type { AddedSource, SourceConfig } from './sources.js';
import { allowedHost, normalizeRecipe, outputProblems, parseJsonDeep, readRecipe, recipeProblems, type Recipe, type RecipeRead, type Send } from './recipe.js';
import { brandName } from './source-probe.js';

export interface CapturedResponse { url: string; method: string; status: number; contentType: string; postData?: string; usedAuth: boolean; body: string }
export interface Evidence {
  pageUrl: string;
  finalUrl: string;
  title: string;
  /** Visible text of the rendered page. */
  text: string;
  links: { href: string; text: string }[];
  responses: CapturedResponse[];
  /** The site's llms.txt, when it has one. */
  llms?: string;
  /** Tools of MCP job servers the site's llms.txt names. */
  mcp?: { url: string; tools: { name: string; description: string; inputSchema: unknown }[]; sample?: { tool: string; arguments: Record<string, unknown>; result: string } }[];
}
export interface AiClient { json(system: string, user: string, maxTokens?: number): Promise<{ value: any; answer: { provider: string; model: string } }> }
export interface InvestigateDeps {
  /** Waits between rate-limited answers. Defaults to a real pause. */
  sleep?: (ms: number) => Promise<void>;
  capture: (url: string) => Promise<Evidence>;
  ai: AiClient;
  send: Send;
  now: string;
  existing: SourceConfig[];
  log?: (line: string) => void;
  rounds?: number;
}
export interface InvestigateInput { url: string; company?: string; country?: string }
export interface InvestigateResult {
  ok: boolean;
  message: string;
  source?: AddedSource;
  read?: RecipeRead;
  steps: string[];
}

const NOISE_HOSTS = /(?:google|gstatic|doubleclick|facebook|hotjar|segment|clarity|linkedin|twitter|tiktok|cloudflareinsights|newrelic|datadog|sentry|intercom|hubspot|cookielaw|onetrust|osano|youtube|vimeo|typekit|fonts\.)/i;
const MAX_EVIDENCE = 26_000;

// Lists of objects inside a JSON value, with the path a recipe would use.
export function jsonLists(value: unknown, path = '', out: { path: string; length: number; keys: string[]; sample: unknown[] }[] = [], depth = 0): typeof out {
  if (depth > 7 || value === null || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    const objects = value.filter(v => v && typeof v === 'object' && !Array.isArray(v));
    if (objects.length >= 1) out.push({ path: `${path}[]`, length: value.length, keys: Object.keys(objects[0] as object).slice(0, 40), sample: objects.slice(0, 2) });
    if (objects[0]) jsonLists(objects[0], `${path}[]`, out, depth + 1);
    return out;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) jsonLists(v, path ? `${path}.${k}` : k, out, depth + 1);
  return out;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

function jobScore(r: CapturedResponse): number {
  const b = r.body.slice(0, 200_000).toLowerCase();
  let s = 0;
  for (const word of ['"title"', 'jobtitle', 'job_title', 'posting', 'position', 'location', 'requisition', 'apply', '<job>', '<item>', 'employment', 'placement']) if (b.includes(word)) s++;
  if (/json/.test(r.contentType)) s += 2;
  if (/xml|rss/.test(r.contentType)) s += 1;
  return s;
}

/** The evidence as text for the model, kept within a fixed size. */
export function summarizeEvidence(e: Evidence): string {
  const parts: string[] = [];
  parts.push(`Page: ${e.pageUrl}${e.finalUrl !== e.pageUrl ? ` (ended at ${e.finalUrl})` : ''}\nTitle: ${e.title}`);
  parts.push(`Visible text (start):\n${clip(e.text.replace(/\s+/g, ' '), 1800)}`);
  const usable = e.responses.filter(r => r.status === 200 && !NOISE_HOSTS.test(new URL(r.url).hostname));
  const allowed = usable.filter(r => allowedHost(r.url, e.pageUrl) && !r.usedAuth).sort((a, b) => jobScore(b) - jobScore(a)).slice(0, 7);
  const blocked = usable.filter(r => !allowed.includes(r) && jobScore(r) >= 3).slice(0, 4);
  allowed.forEach((r, i) => {
    let detail = '';
    if (/json/.test(r.contentType) || /^\s*[[{]/.test(r.body)) {
      try {
        const top = parseJsonDeep(r.body);
        const lists = jsonLists(top).sort((a, b) => b.length - a.length).slice(0, 3);
        detail = lists.map(l => `  list at "${l.path}" with ${l.length} entries, keys: ${l.keys.join(', ')}\n  first entries: ${clip(JSON.stringify(l.sample), 1400)}`).join('\n') || `  ${clip(r.body, 900)}`;
        if (typeof JSON.parse(r.body) === 'string') detail = `  (the API sends its JSON inside a JSON string, and recipes unwrap it automatically)\n${detail}`;
        if (top && typeof top === 'object' && !Array.isArray(top)) detail = `  top-level keys: ${Object.keys(top).slice(0, 25).join(', ')}\n${detail}`;
      } catch { detail = `  ${clip(r.body, 900)}`; }
    } else detail = `  ${clip(r.body.replace(/\s+/g, ' '), 1500)}`;
    parts.push(`Response ${i + 1}: ${r.method} ${r.url} (${r.contentType || 'unknown type'}, ${r.body.length} characters)${r.postData ? `\n  request body: ${clip(r.postData, 700)}` : ''}\n${detail}`);
  });
  if (blocked.length) parts.push(`Responses that look like job data but may not be used, because they are on another site or need a key from the page:\n${blocked.map(r => `  ${r.method} ${r.url}${r.usedAuth ? ' (sent an Authorization header)' : ''}`).join('\n')}`);
  const jobLinks = e.links.filter(l => /job|career|position|opening|requisition|apply|vacanc/i.test(l.href + l.text)).slice(0, 25);
  if (jobLinks.length) parts.push(`Job-like links on the rendered page:\n${jobLinks.map(l => `  ${clip(l.text, 80)} -> ${l.href}`).join('\n')}`);
  if (e.llms) parts.push(`The site's llms.txt (start):\n${clip(e.llms, 1500)}`);
  for (const server of e.mcp ?? []) {
    const read = server.tools.filter(t => !/(?:create|update|delete|apply|submit|send)/i.test(t.name)).slice(0, 10);
    let sample = '';
    if (server.sample) {
      let shown = clip(server.sample.result, 1800);
      try {
        const lists = jsonLists(JSON.parse(server.sample.result)).sort((a, b) => b.length - a.length).slice(0, 2);
        const top = JSON.parse(server.sample.result);
        if (lists.length) shown = `${top && typeof top === 'object' && !Array.isArray(top) ? `top-level keys: ${Object.keys(top).join(', ')}\n    ` : ''}${lists.map(l => `list at "${l.path}" with keys: ${l.keys.join(', ')}\n    first entries: ${clip(JSON.stringify(l.sample), 1400)}`).join('\n    ')}`;
      } catch { /* shown as text */ }
      sample = `\n  Sample result of ${server.sample.tool} with ${JSON.stringify(server.sample.arguments)}:\n    ${shown}`;
    }
    parts.push(`MCP SERVER TOOLS at ${server.url} (named in ${new URL(e.pageUrl).origin}/llms.txt):\n${read.map(t => `  ${t.name}: ${clip(t.description, 160)}\n    input: ${clip(JSON.stringify(t.inputSchema), 900)}`).join('\n')}${sample}`);
  }
  let text = parts.join('\n\n');
  if (text.length > MAX_EVIDENCE) text = `${text.slice(0, MAX_EVIDENCE)}\n[evidence cut to fit]`;
  return text;
}

export const SYSTEM = `You are the source investigator for Contract Atlas, a site that lists public contract, temporary and project job openings. A user pasted a link to a job page that the built-in readers could not handle. You get evidence recorded by a headless browser: the rendered page, its links, and the data responses the page loaded. Your task is to write a RECIPE that a plain program will follow on every refresh to read the open roles, with no AI involved.

Answer with one JSON object and nothing else, in one of two shapes.
1. {"recipe": {...}, "reason": "one or two sentences"}
2. {"impossible": "why the roles cannot be read under the rules"}

The recipe shape:
{
  "format": "json" | "xml" | "html" | "mcp",
  "request": {"url": "https://...", "method": "GET" | "POST", "body": {optional JSON body for POST}, "tool": "mcp tool name, mcp only", "arguments": {mcp tool arguments, mcp only}},
  "endorsedBy": "https://company-site/llms.txt, only for a job server on another host that the company's llms.txt names",
  "paging": {"param": "page", "in": "query" | "body" | "arguments", "kind": "page" | "offset", "start": 1, "size": 50, "maxPages": 20, "totalPath": "optional path to the total count"},
  "items": "path to the list of roles",
  "fields": {"id": "...", "title": "...", "url": "...", "urlTemplate": "https://site/jobs/{id}", "location": "...", "postedAt": "...", "employmentType": "...", "description": "...", "pay": "..."},
  "contract": "fields" | "request",
  "notes": "what this reads"
}

Paths for JSON look like data.jobs[] for a list, and fields are paths inside one role, such as title or location.city. Use [] after a key that holds a list, and title|name to give alternatives. For XML and HTML, items is a CSS selector and each field is a CSS selector inside the role, with @attr for an attribute, such as "a.job-link@href". Use "." for the role element itself. Omit paging when one request returns every role. fields.title and either fields.url or fields.urlTemplate are required. urlTemplate may use {id} or any other field name.

Rules you must follow.
- Only use a request you saw in the evidence or a close variant of it, such as a larger page size, another page number or a contract filter the API offers. Never invent endpoints.
- The request must be an https address on the company's own site or a known job board host. Responses marked as not usable may not be used.
- Never put keys, tokens, nonces, sessions or Authorization values in a recipe, even when the page shows them.
- Contract work only. Prefer "contract": "fields" and map fields.employmentType to the value that names the placement or job type, such as Temporary, Contract, Temp to Perm, Project or Freelance. Use "contract": "request" only when the request itself visibly asks for contract or temporary roles, for example a parameter like type=contract.
- A Model Context Protocol (MCP) job server is allowed when the company's own llms.txt names it. Use format "mcp", put the server address in request.url, the name of its job search or list tool in request.tool, filters in request.arguments, page with "in": "arguments", and set endorsedBy to the llms.txt address. The tool result is parsed as JSON, so items is a path inside it. The MCP SERVER TOOLS section, when present, lists the tools and their inputs.
- Prefer JSON APIs over HTML. Use HTML selectors only when the roles are in the page's own HTML as served without scripts.
- Answer "impossible" when the roles only come from another site's private service, need a key from the page, or need signing in. Say which.`;

function hostLabel(url: string): string { return new URL(url).hostname.replace(/^www\./, ''); }

function slug(text: string): string { return text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'source'; }

/** Runs the investigation and returns a source ready to save when it works. */
export async function investigate(input: InvestigateInput, deps: InvestigateDeps): Promise<InvestigateResult> {
  const steps: string[] = [];
  const note = (line: string) => { steps.push(line); deps.log?.(line); };
  const evidence = await deps.capture(input.url);
  note(`The browser rendered ${evidence.finalUrl} and recorded ${evidence.responses.length} responses.`);
  const company = input.company?.trim() || brandName(evidence.title) || hostLabel(evidence.pageUrl).split('.')[0];
  const taken = new Set(deps.existing.map(s => s.id));
  let id = slug(company);
  for (let n = 2; taken.has(id); n++) id = `${slug(company)}-${n}`;
  const config: SourceConfig = { id, company, provider: 'Recipe', url: evidence.pageUrl, country: input.country || 'US', contractOnly: true };

  const brief = summarizeEvidence(evidence);
  let messages = `EVIDENCE\n${brief}`;
  const rounds = deps.rounds ?? 4;
  const sleep = deps.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)));
  // Rate limits are a matter of waiting, so up to three of them do not use up
  // a round. Each wait is a minute, the window both providers count in.
  let waits = 0;
  for (let round = 1; round <= rounds; round++) {
    let value: any, answer;
    try { ({ value, answer } = await deps.ai.json(SYSTEM, messages, 3500)); }
    catch (error) {
      if (/rate limited/i.test((error as Error).message) && waits < 3) {
        waits++;
        note(`Round ${round}: both AI providers were rate limited, so the investigator waits a minute and tries again.`);
        await sleep(60_000);
        round--;
        continue;
      }
      note(`Round ${round}: the AI could not answer (${(error as Error).message}).`);
      // A spending alarm or a missing provider ends the run. A malformed
      // answer only costs this round.
      if ((error as Error).name === 'SpendDetected' || !/JSON|timeout|aborted|rate limited/i.test((error as Error).message) || round === rounds) return { ok: false, message: `The AI investigator could not finish: ${(error as Error).message}`, steps };
      continue;
    }
    note(`Round ${round}: ${answer.provider} model ${answer.model} answered.`);
    if (typeof value?.impossible === 'string') {
      note(`The AI concluded the roles cannot be read: ${value.impossible}`);
      return { ok: false, message: `The roles cannot be read under Contract Atlas's rules. ${value.impossible}`, steps };
    }
    const recipe = value?.recipe ? normalizeRecipe(value.recipe) : undefined as unknown as Recipe;
    const problems = recipe ? recipeProblems(recipe, evidence.pageUrl) : ['The answer had no recipe.'];
    let read: RecipeRead | undefined;
    if (!problems.length) {
      try {
        read = await readRecipe(config, recipe, deps.send, deps.now, 2);
        problems.push(...outputProblems(read));
      } catch (error) { problems.push(`Running the recipe failed: ${(error as Error).message}`); }
    }
    if (!problems.length && read) {
      // A couple of role links must open, so the recipe cannot invent pages.
      const links = read.jobs.slice(0, 2).map(j => j.applyUrl);
      let opened = 0;
      for (const link of links) { try { await deps.send({ url: link, method: 'GET' }); opened++; } catch { /* counted below */ } }
      if (links.length && !opened) problems.push(`None of the sampled role links opened (${links.join(', ')}). Fix fields.url or fields.urlTemplate.`);
    }
    if (!problems.length && read) {
      note(`Round ${round}: the recipe read ${read.listed} roles, ${read.jobs.length} of them contract work.`);
      const source: AddedSource = { id, company, provider: 'Recipe', url: evidence.pageUrl, country: config.country, recipe: { ...recipe, notes: clip(String(value.reason ?? recipe.notes ?? ''), 400) }, addedAt: deps.now };
      return { ok: true, source, read, steps, message: `${company} can be added. The AI built a recipe that reads ${read.jobs.length} contract ${read.jobs.length === 1 ? 'role' : 'roles'} from ${read.listed} listed on the first pages${read.total ? ` of ${read.total}` : ''}.` };
    }
    note(`Round ${round}: the recipe was not accepted. ${problems.join(' ')}`);
    const sample = read ? `\nWhat the recipe read (first roles): ${clip(JSON.stringify(read.sample), 1500)}` : '';
    messages = `EVIDENCE\n${brief}\n\nYOUR LAST RECIPE\n${clip(JSON.stringify(recipe ?? value), 2500)}\n\nPROBLEMS FOUND WHEN IT RAN\n${problems.join('\n')}${sample}\n\nFix the recipe, or answer "impossible" if the rules rule it out.`;
  }
  return { ok: false, message: `The AI investigator tried ${rounds} recipes and none produced valid contract roles.`, steps };
}
