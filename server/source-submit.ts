// The "Add a source" form's endpoints. With accounts switched on, anyone who
// is signed in may use them, a few times a day. Without accounts they need the
// passcode set in Vercel.
//   POST /api/sources/check   checks a link and returns the full report
//   POST /api/sources/add     starts the Add source workflow, which checks the
//                             link again, saves it and refreshes the feed
//   GET  /api/sources/status  how that run went, in plain words
//   GET  /api/sources/submit  tells the page whether the form is set up
// The page never sees where the workflow runs. The status route reads the
// result and the reason from GitHub and passes on only the outcome.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createSafeGet } from './safe-fetch.js';
import { SOURCES } from './sources.js';
import { fulltimeBoards, linkProblem, probeSource, type ProbeDeps, type ProbeReport } from './source-probe.js';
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
  /** The Full-time boards to treat as already read; tests pass their own. */
  boardsInUse?: ProbeDeps['boardsInUse'];
  now?: () => number;
}
export const SUBMIT_PATHS = ['/api/sources/check', '/api/sources/add', '/api/sources/submit', '/api/sources/status'];
/** Who is asking, when accounts are on. */
export interface SubmitContext { accounts: boolean; user: string | null; allow?: (what: string, perDay: number) => Promise<boolean> }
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

  const github = (path: string, init: RequestInit = {}) => doFetch(`https://api.github.com/repos/${repo}/${path}`, { ...init, headers: { Authorization: `Bearer ${deps.env.GITHUB_DISPATCH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'nautilus', ...(init.headers ?? {}) } });

  return async function handle(request: Request, ctx: SubmitContext = { accounts: false, user: null }): Promise<Response> {
    const path = new URL(request.url).pathname;
    const byAccount = ctx.accounts;
    const enabled = byAccount || !!deps.env.SOURCE_SUBMIT_PASSCODE;
    if (path === '/api/sources/submit') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Use GET.' }, 405);
      return json({ enabled, canAdd: enabled && !!deps.env.GITHUB_DISPATCH_TOKEN, needsPasscode: !byAccount, needsSignIn: byAccount && !ctx.user });
    }
    if (path === '/api/sources/status') {
      if (request.method !== 'GET') return json({ error: 'Use GET.' }, 405);
      if (byAccount && !ctx.user) return json({ error: 'Sign in to follow your request.' }, 401);
      const id = new URL(request.url).searchParams.get('id') ?? '';
      if (!/^[a-z0-9]{16,40}$/.test(id) || !deps.env.GITHUB_DISPATCH_TOKEN) return json({ error: 'That request is not known.' }, 404);
      return json(await runStatus(id));
    }
    if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405);
    if (!enabled) return json({ error: 'Adding sources is not switched on for this site.' }, 503);
    if (byAccount && !ctx.user) return json({ error: 'Sign in to add a source.' }, 401);
    const ip = clientKey(request.headers.get('x-forwarded-for'));
    const tries = byAccount ? { locked: false, forgive: () => {} } : attempt(ip);
    if (tries.locked) return json({ error: 'Too many wrong passcodes. Try again in a few minutes.' }, 429);
    let body: Record<string, unknown>;
    try {
      const text = await request.text();
      if (text.length > 4096) return json({ error: 'The request is too large.' }, 413);
      body = JSON.parse(text);
    } catch { return json({ error: 'Send the link as JSON.' }, 400); }
    if (!byAccount && !passcodeMatches(body.passcode, deps.env.SOURCE_SUBMIT_PASSCODE)) return json({ error: 'That passcode is not right.' }, 401);
    tries.forgive();
    if (byAccount && ctx.allow && !(await ctx.allow(path === '/api/sources/add' ? 'source-add' : 'source-check', path === '/api/sources/add' ? 5 : 40))) return json({ error: path === '/api/sources/add' ? 'You have added five sources today. Try again tomorrow.' : 'You have checked many links today. Try again tomorrow.' }, 429);
    const url = clean(body.url, 500), company = clean(body.company, 80), country = clean(body.country, 40);
    const problem = linkProblem(url);
    if (problem) return json({ error: problem }, 400);

    if (path === '/api/sources/check') {
      const deadline = deps.deadlineMs ?? 25_000;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), deadline); });
      const report = await Promise.race([probeSource({ url, company, country }, { get, existing: SOURCES, boardsInUse: deps.boardsInUse ?? fulltimeBoards() }), timeout]).finally(() => clearTimeout(timer));
      if (!report) return json({ error: `The check took longer than ${Math.round(deadline / 1000)} seconds. Start the Add source workflow instead, which has more time.` }, 504);
      return json(report satisfies ProbeReport);
    }

    if (path === '/api/sources/add') {
      const token = deps.env.GITHUB_DISPATCH_TOKEN;
      if (!token) return json({ error: 'Adding sources from the site needs GITHUB_DISPATCH_TOKEN in Vercel. The Add source workflow in GitHub Actions works without it.' }, 503);
      const id = randomBytes(12).toString('hex');
      const response = await github(`actions/workflows/${WORKFLOW}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { url, company, country: country || 'US', request_id: id } }) });
      if (!response.ok) return json({ error: 'The check could not be started right now. Try again in a few minutes.' }, 502);
      return json({ ok: true, id, message: 'Nautilus is checking the link again and, if it passes, adding it. This takes about 5 to 15 minutes. You can keep browsing while it runs.' }, 202);
    }
    return json({ error: 'API endpoint not found.' }, 404);
  };

  // Finds the run started for a request and says how it went. The reason
  // for a failure comes from the annotation the add-source script writes.
  async function runStatus(id: string): Promise<{ state: 'waiting' | 'running' | 'added' | 'failed'; message: string }> {
    const r = await github(`actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=100`);
    if (!r.ok) return { state: 'waiting', message: 'Still waiting for the check to start.' };
    const runs = ((await r.json()) as { workflow_runs?: { id: number; display_title?: string; status: string; conclusion: string | null }[] }).workflow_runs ?? [];
    const run = runs.find(x => x.display_title?.includes(id));
    if (!run) return { state: 'waiting', message: 'Waiting for the check to start.' };
    if (run.status !== 'completed') return { state: 'running', message: run.status === 'queued' ? 'Waiting in line behind another check.' : 'Checking the link and reading its roles.' };
    const notes = await annotations(run.id);
    if (run.conclusion === 'success') return { state: 'added', message: notes.notice ?? 'The source passed every check and was added. Its roles appear on the site after the next refresh, in about 10 minutes.' };
    return { state: 'failed', message: notes.error ?? 'The source did not pass the checks, so it was not added.' };
  }
  async function annotations(runId: number): Promise<{ notice?: string; error?: string }> {
    try {
      const jobs = ((await (await github(`actions/runs/${runId}/jobs`)).json()) as { jobs?: { id: number; steps?: { name: string; conclusion: string | null }[] }[] }).jobs ?? [];
      const job = jobs[0];
      if (!job) return {};
      const res = await github(`check-runs/${job.id}/annotations`);
      const list = res.ok ? (await res.json()) as { annotation_level: string; title?: string; message: string }[] : [];
      // A token without the Checks permission reads the same lines from the job log.
      let log = '';
      if (!Array.isArray(list) || !list.length) { const l = await github(`actions/jobs/${job.id}/logs`); log = l.ok ? await l.text() : ''; }
      const fromLog = (level: string) => log.split('\n').map(line => line.match(new RegExp(`##\\[${level}\\](.*)$`))?.[1]?.trim()).find(m => m && !/^Process completed with exit code/.test(m));
      const pick = (title: string) => (Array.isArray(list) ? list.find(a => a.title === title)?.message : undefined) ?? fromLog(title === 'Added' ? 'notice' : 'error');
      const failedStep = job.steps?.find(st => st.conclusion === 'failure')?.name ?? '';
      const fallback = /Check code/.test(failedStep) ? 'The source was read but did not pass the site\'s own checks, so it was not added.' : /Save/.test(failedStep) ? 'The source passed but could not be saved. Try again in a few minutes.' : undefined;
      return { notice: pick('Added'), error: pick('Not added') ?? fallback };
    } catch { return {}; }
  }
}
