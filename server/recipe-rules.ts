// The rules every recipe must meet, kept apart from the reader so the source
// list can check saved recipes without importing the reader, which imports the
// source list in turn. This module imports nothing.

export interface RecipeFields {
  id?: string;
  title: string;
  url?: string;
  /** Builds the link from the role's own values, such as https://acme.com/jobs/{id}. */
  urlTemplate?: string;
  location?: string;
  postedAt?: string;
  employmentType?: string;
  description?: string;
  pay?: string;
}
export interface RecipePaging {
  /** Query, body or tool argument that moves through the results. */
  param: string;
  in: 'query' | 'body' | 'arguments';
  /** 'page' counts 1, 2, 3, and 'offset' counts 0, size, 2 times size. */
  kind: 'page' | 'offset';
  start: number;
  size: number;
  maxPages: number;
  /** Where the response states how many results exist in all, when it does. */
  totalPath?: string;
}
export interface Recipe {
  /** 'mcp' calls a tool on a public Model Context Protocol job server. */
  format: 'json' | 'xml' | 'html' | 'mcp';
  request: { url: string; method: 'GET' | 'POST'; body?: unknown; tool?: string; arguments?: Record<string, unknown> };
  /** The company's own llms.txt that names request.url, for a job server on another host. */
  endorsedBy?: string;
  paging?: RecipePaging;
  /** A path to the list of roles for JSON, or a CSS selector for XML and HTML. */
  items: string;
  fields: RecipeFields;
  /** 'fields' checks each role's own job type or title for contract work.
   * 'request' means the request itself asks only for contract roles. */
  contract: 'fields' | 'request';
  /** The investigator's short explanation of what the recipe reads. */
  notes?: string;
}


export const MAX_PAGES = 40;
const MAX_SIZE = 200;
// Hosts of job boards a company may send its roles to. A recipe may read from
// these and its roles may link to them, besides the company's own site.
const JOB_HOSTS = ['greenhouse.io', 'lever.co', 'ashbyhq.com', 'workable.com', 'smartrecruiters.com', 'myworkdayjobs.com', 'myworkdaysite.com', 'icims.com', 'jobvite.com', 'bullhornstaffing.com', 'bullhorn.com', 'applytojob.com', 'recruitee.com', 'breezy.hr', 'jazzhr.com', 'taleo.net', 'successfactors.com', 'oraclecloud.com', 'paylocity.com', 'adp.com', 'ultipro.com', 'rippling.com', 'teamtailor.com', 'personio.de', 'pinpointhq.com', 'dover.com', 'gem.com', 'jobs.workable.com', 'careers-page.com', 'hirebridge.com', 'avature.net', 'phenompeople.com'];
// Parameter names that carry credentials. A recipe that sends one is refused,
// because a key printed in a page is meant for that page, not for us.
const SECRET_PARAM = /(?:^|[_.-])(?:api[_-]?key|apikey|key|token|access[_-]?token|auth|authorization|secret|signature|sig|password|session|nonce|client[_-]?secret)$/i;

function site(host: string): string { return host.toLowerCase().replace(/^www\./, ''); }
export function sameSite(host: string, page: string): boolean {
  const a = site(host), b = site(page);
  if (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)) return true;
  // Sister hosts of one company, such as jobs.acme.com and careers.acme.com.
  const root = (h: string) => h.split('.').slice(-2).join('.');
  return root(a) === root(b) && root(a).length > 6;
}
export function jobHost(host: string): boolean {
  const h = site(host);
  return JOB_HOSTS.some(j => h === j || h.endsWith(`.${j}`));
}
/** True when a request or link may be used for a source whose page is pageUrl. */
export function allowedHost(raw: string, pageUrl: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && (sameSite(u.hostname, new URL(pageUrl).hostname) || jobHost(u.hostname));
  } catch { return false; }
}

function secretKeys(value: unknown, found: string[] = [], depth = 0): string[] {
  if (depth > 6 || !value || typeof value !== 'object') return found;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_PARAM.test(k)) found.push(k);
    secretKeys(v, found, depth + 1);
  }
  return found;
}

/** Fills values a model often leaves out but that have one safe answer, such
 * as POST for a job server call or a modest page size. Nothing it adds can
 * widen what the recipe may reach. */
export function normalizeRecipe(value: any): Recipe {
  if (!value || typeof value !== 'object') return value;
  const recipe = structuredClone(value);
  recipe.request = recipe.request && typeof recipe.request === 'object' ? recipe.request : {};
  const method = String(recipe.request.method ?? '').toUpperCase();
  recipe.request.method = recipe.format === 'mcp' ? 'POST' : method === 'POST' ? 'POST' : 'GET';
  if (recipe.contract !== 'request') recipe.contract = 'fields';
  if (recipe.paging && typeof recipe.paging === 'object') {
    const p = recipe.paging;
    p.in = p.in ?? (recipe.format === 'mcp' ? 'arguments' : 'query');
    p.kind = p.kind === 'page' ? 'page' : 'offset';
    p.size = Math.min(Math.max(Math.round(Number(p.size) || 50), 1), MAX_SIZE);
    p.maxPages = Math.min(Math.max(Math.round(Number(p.maxPages) || 20), 1), MAX_PAGES);
    p.start = Number.isInteger(p.start) && p.start >= 0 ? p.start : p.kind === 'page' ? 1 : 0;
    // A model often names the paging value as "page" when the request keeps it
    // nested, as in payload.page. When that name appears exactly once inside
    // the body or arguments, the full path is used.
    const target = p.in === 'body' ? recipe.request.body : p.in === 'arguments' ? recipe.request.arguments : undefined;
    if (target && typeof target === 'object' && typeof p.param === 'string' && !p.param.includes('.') && !(p.param in target)) {
      const found = keyPaths(target, p.param);
      if (found.length === 1) p.param = found[0];
    }
  } else delete recipe.paging;
  return recipe;
}

function keyPaths(value: unknown, key: string, prefix = '', out: string[] = [], depth = 0): string[] {
  if (depth > 5 || !value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (k === key) out.push(path);
    keyPaths(v, key, path, out, depth + 1);
  }
  return out;
}

/** True when endorsedBy is the llms.txt of the page's own site. */
export function endorsementOk(endorsedBy: unknown, pageUrl: string): boolean {
  if (typeof endorsedBy !== 'string') return false;
  try {
    const u = new URL(endorsedBy);
    return u.protocol === 'https:' && sameSite(u.hostname, new URL(pageUrl).hostname) && /^\/llms(?:-full)?\.txt$/.test(u.pathname);
  } catch { return false; }
}

/** Reasons a recipe may not be used, empty when it is acceptable. */
export function recipeProblems(recipe: Recipe, pageUrl: string): string[] {
  const out: string[] = [];
  if (!recipe || typeof recipe !== 'object') return ['The recipe is not an object.'];
  if (!['json', 'xml', 'html', 'mcp'].includes(recipe.format)) out.push('format must be json, xml, html or mcp.');
  const req = recipe.request;
  if (!req || typeof req.url !== 'string') out.push('request.url is missing.');
  else {
    const endorsed = endorsementOk(recipe.endorsedBy, pageUrl) && /^https:/.test(req.url);
    if (!allowedHost(req.url, pageUrl) && !endorsed) out.push(`request.url must be an https address on the company's own site or a known job board, or a job server the company's own llms.txt names in endorsedBy, not ${req.url}.`);
    try {
      const keys = [...new URL(req.url).searchParams.keys()].filter(k => SECRET_PARAM.test(k));
      if (keys.length) out.push(`request.url carries credential parameters (${keys.join(', ')}). Keys found in a page may not be reused.`);
    } catch { /* reported above */ }
  }
  if (req && !['GET', 'POST'].includes(req.method)) out.push('request.method must be GET or POST.');
  if (recipe.format === 'mcp') {
    if (req?.method !== 'POST') out.push('An mcp recipe uses POST.');
    if (typeof req?.tool !== 'string' || !/^[\w.-]{1,80}$/.test(req.tool)) out.push('An mcp recipe needs request.tool, the name of a search or list tool.');
    if (/(?:create|update|delete|remove|apply|submit|send|post_|write|set_)/i.test(req?.tool ?? '')) out.push('An mcp recipe may only call tools that read job listings.');
    if (req?.arguments !== undefined && (typeof req.arguments !== 'object' || Array.isArray(req.arguments))) out.push('request.arguments must be an object.');
    const keys = secretKeys(req?.arguments);
    if (keys.length) out.push(`request.arguments carries credential fields (${keys.join(', ')}).`);
  } else if (req?.tool !== undefined || req?.arguments !== undefined) out.push('request.tool and request.arguments are only for mcp recipes.');
  if (req?.body !== undefined) {
    if (req.method !== 'POST') out.push('Only a POST request may have a body.');
    const keys = secretKeys(req.body);
    if (keys.length) out.push(`request.body carries credential fields (${keys.join(', ')}). Keys found in a page may not be reused.`);
    if (JSON.stringify(req.body).length > 4000) out.push('request.body is too large.');
  }
  if (typeof recipe.items !== 'string' || !recipe.items.trim()) out.push('items is missing.');
  if (!recipe.fields || typeof recipe.fields.title !== 'string' || !recipe.fields.title) out.push('fields.title is missing.');
  if (recipe.fields && !recipe.fields.url && !recipe.fields.urlTemplate) out.push('fields.url or fields.urlTemplate is needed so every role links to its page.');
  if (recipe.fields?.urlTemplate && !/^https:\/\//.test(recipe.fields.urlTemplate)) out.push('fields.urlTemplate must start with https://.');
  if (recipe.contract !== 'fields' && recipe.contract !== 'request') out.push('contract must be fields or request.');
  if (recipe.contract === 'request') {
    const text = `${req?.url ?? ''} ${JSON.stringify(req?.body ?? '')} ${JSON.stringify(req?.arguments ?? '')}`.toLowerCase();
    if (!/contract|temp|freelance|project|contingent|interim|fixed[- _]?term|c2h|1099/.test(text)) out.push('contract "request" is only allowed when the request visibly filters to contract, temporary or project roles. Use "fields" otherwise.');
  }
  const p = recipe.paging;
  if (p) {
    if (typeof p.param !== 'string' || !p.param) out.push('paging.param is missing.');
    if (!['query', 'body', 'arguments'].includes(p.in)) out.push('paging.in must be query, body or arguments.');
    if (p.in === 'body' && (req?.method !== 'POST' || recipe.format === 'mcp')) out.push('Body paging needs a POST request that is not mcp.');
    if (p.in === 'arguments' && recipe.format !== 'mcp') out.push('Argument paging is only for mcp recipes.');
    if (p.kind !== 'page' && p.kind !== 'offset') out.push('paging.kind must be page or offset.');
    if (!Number.isInteger(p.start) || p.start < 0) out.push('paging.start must be a whole number.');
    if (!Number.isInteger(p.size) || p.size < 1 || p.size > MAX_SIZE) out.push(`paging.size must be between 1 and ${MAX_SIZE}.`);
    if (!Number.isInteger(p.maxPages) || p.maxPages < 1 || p.maxPages > MAX_PAGES) out.push(`paging.maxPages must be between 1 and ${MAX_PAGES}.`);
  }
  return out;
}

