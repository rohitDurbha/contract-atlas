// The "Add a source" form's two endpoints. They are the only routes on the
// site that accept POST, and both need the passcode set in Vercel.
//   POST /api/sources/check  checks a link and returns the full report
//   POST /api/sources/add    starts the Add source workflow, which checks the
//                            link again, saves it and refreshes the feed
//   GET  /api/sources/submit tells the page whether the form is set up
import { createHash, timingSafeEqual } from 'node:crypto';
import { createSafeGet } from './safe-fetch.js';
import { SOURCES } from './sources.js';
import { linkProblem, probeSource, type ProbeReport } from './source-probe.js';
import type { Get } from './startups/boards.js';

export interface SubmitEnv {
  /** Passcode the form must send. Without it both POST routes are off. */
  SOURCE_SUBMIT_PASSCODE?: string;
  /** Fine-grained GitHub token with Actions read and write on the repository. */
  GITHUB_DISPATCH_TOKEN?: string;
  /** owner/name, defaults to rohitdurbha/contract-atlas. */
  GITHUB_REPOSITORY?: string;
}
export interface SubmitDeps {
  env: SubmitEnv;
  get?: Get;
  fetch?: typeof fetch;
  /** Milliseconds the link check may take before it gives up. */
  deadlineMs?: number;
  now?: () => number;
}
export const SUBMIT_PATHS = ['/api/sources/check', '/api/sources/add', '/api/sources/submit'];
const WORKFLOW = 'add-source.yml';
const MAX_FAILURES = 8;
const FAILURE_WINDOW_MS = 10 * 60_000;

function digest(value: string): Buffer { return createHash('sha256').update(value).digest(); }
export function passcodeMatches(given: unknown, expected: string | undefined): boolean {
  if (!expected || typeof given !== 'string' || !given) return false;
  return timingSafeEqual(digest(given), digest(expected));
}
/** The address attempts are counted under. IPv6 clients usually hold a
 * whole /64, so they are counted by its first four groups. */
export function clientKey(forwarded: string | null): string {
  const ip = forwarded?.split(',')[0].trim() || 'unknown';
  if (!ip.includes(':')) return ip;
  const full = ip.includes('::') ? (() => { const [head, tail] = ip.split('::'); const h = head ? head.split(':') : [], t = tail ? tail.split(':') : []; return [...h, ...Array(8 - h.length - t.length).fill('0'), ...t]; })() : ip.split(':');
  return full.slice(0, 4).map(g => g.toLowerCase().replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}
function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';
}

export function createSourceSubmitHandler(deps: SubmitDeps) {
  const get = deps.get ?? createSafeGet();
  const doFetch = deps.fetch ?? fetch;
  const clock = deps.now ?? Date.now;
  const failures = new Map<string, number[]>();
  const repo = deps.env.GITHUB_REPOSITORY || 'rohitdurbha/contract-atlas';

  // Wrong passcodes are counted per address (per /64 for IPv6), so the form
  // cannot be used to guess the passcode quickly. Each attempt is counted
  // before its body is read and forgiven only when the passcode is right, so
  // a burst of parallel requests cannot slip past the limit. The count lives
  // in each function instance, which is why the passcode should be long.
  function attempt(ip: string): { locked: boolean; forgive: () => void } {
    if (failures.size > 5000) failures.clear();
    const recent = (failures.get(ip) ?? []).filter(t => clock() - t < FAILURE_WINDOW_MS);
    if (recent.length >= MAX_FAILURES) { failures.set(ip, recent); return { locked: true, forgive: () => {} }; }
    const stamp = clock();
    recent.push(stamp);
    failures.set(ip, recent);
    return { locked: false, forgive: () => { const list = failures.get(ip); const i = list?.indexOf(stamp) ?? -1; if (i >= 0) list!.splice(i, 1); } };
  }

  return async function handle(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const enabled = !!deps.env.SOURCE_SUBMIT_PASSCODE;
    if (path === '/api/sources/submit') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Use GET.' }, 405);
      return json({ enabled, canAdd: enabled && !!deps.env.GITHUB_DISPATCH_TOKEN });
    }
    if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405);
    if (!enabled) return json({ error: 'Adding sources is not set up on this site yet. Set SOURCE_SUBMIT_PASSCODE in Vercel.' }, 503);
    const ip = clientKey(request.headers.get('x-forwarded-for'));
    const tries = attempt(ip);
    if (tries.locked) return json({ error: 'Too many wrong passcodes. Try again in a few minutes.' }, 429);
    let body: Record<string, unknown>;
    try {
      const text = await request.text();
      if (text.length > 4096) return json({ error: 'The request is too large.' }, 413);
      body = JSON.parse(text);
    } catch { return json({ error: 'Send the link as JSON.' }, 400); }
    if (!passcodeMatches(body.passcode, deps.env.SOURCE_SUBMIT_PASSCODE)) return json({ error: 'That passcode is not right.' }, 401);
    tries.forgive();
    const url = clean(body.url, 500), company = clean(body.company, 80), country = clean(body.country, 40);
    const problem = linkProblem(url);
    if (problem) return json({ error: problem }, 400);

    if (path === '/api/sources/check') {
      const deadline = deps.deadlineMs ?? 25_000;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), deadline); });
      const report = await Promise.race([probeSource({ url, company, country }, { get, existing: SOURCES }), timeout]).finally(() => clearTimeout(timer));
      if (!report) return json({ error: `The check took longer than ${Math.round(deadline / 1000)} seconds. Start the Add source workflow instead, which has more time.` }, 504);
      return json(report satisfies ProbeReport);
    }

    if (path === '/api/sources/add') {
      const token = deps.env.GITHUB_DISPATCH_TOKEN;
      if (!token) return json({ error: 'Adding sources from the site needs GITHUB_DISPATCH_TOKEN in Vercel. The Add source workflow in GitHub Actions works without it.' }, 503);
      const runsUrl = `https://github.com/${repo}/actions/workflows/${WORKFLOW}`;
      const response = await doFetch(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'contract-atlas' },
        body: JSON.stringify({ ref: 'main', inputs: { url, company, country: country || 'US' } }),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        return json({ error: `GitHub did not start the workflow (HTTP ${response.status}${detail ? `, ${detail.slice(0, 160)}` : ''}).` }, 502);
      }
      return json({ ok: true, runsUrl, message: 'The Add source workflow has started. It checks the link again, saves it and refreshes the feed, which takes about 5 to 10 minutes.' }, 202);
    }
    return json({ error: 'API endpoint not found.' }, 404);
  };
}
