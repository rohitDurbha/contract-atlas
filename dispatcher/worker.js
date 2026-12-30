// Free Cloudflare Worker that starts the site's refresh cycle on time.
//
// GitHub runs scheduled workflows on a best-effort basis and drops many of
// them when its queue is busy, so the two-hour schedule ran only a few times
// a day. Cloudflare cron triggers fire on time on the free plan, so every two
// hours this worker asks GitHub to start the Full-time workflow. When that
// finishes it always starts the refresh, which collects the contract and
// startup roles and publishes the site once. All three feeds therefore
// refresh every two hours.
//
// Three runs a day read all of the about 4,800 Full-time boards (a full
// sweep). The others read only the boards that have posted a matching role in
// the last week (a hot sweep), which keeps the requests to those job boards
// low. The worker uses a few milliseconds of CPU, well inside the free plan.
//
// Secrets (set with `npx wrangler secret put GITHUB_TOKEN`):
//   GITHUB_TOKEN  fine-grained token with Actions read and write on this repo
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(dispatch(env, sweepFor(event?.scheduledTime ?? Date.now(), env)));
  },
  // GET /status reports the latest run of both workflows, to check by hand.
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/status') return new Response('Not found', { status: 404 });
    const out = {};
    for (const [key, file] of [['fulltime', env.WORKFLOW], ['refresh', env.REFRESH_WORKFLOW]]) {
      if (!file) continue;
      const response = await github(env, `actions/workflows/${file}/runs?per_page=1`);
      const data = await response.json().catch(() => ({}));
      // A bad or expired token must not look like a workflow that never ran.
      if (!response.ok) return Response.json({ status: 'error', github: response.status, message: data.message ?? null }, { status: 502 });
      const run = data.workflow_runs?.[0];
      out[key] = run ? { status: run.status, conclusion: run.conclusion, event: run.event, startedAt: run.run_started_at } : { status: 'none' };
    }
    return Response.json(out);
  },
};

/** A full sweep at the listed UTC hours, a hot sweep the rest of the time. */
export function sweepFor(time, env) {
  const hours = String(env.FULL_SWEEP_HOURS ?? '0,8,16').split(',').map(Number);
  return hours.includes(new Date(time).getUTCHours()) ? 'full' : 'hot';
}

async function dispatch(env, sweep) {
  const response = await github(env, `actions/workflows/${env.WORKFLOW}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: env.BRANCH, inputs: { sweep } }),
  });
  if (response.status !== 204) throw new Error(`Workflow dispatch failed with HTTP ${response.status}: ${await response.text()}`);
}

function github(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.REPOSITORY}/${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      'User-Agent': 'contract-atlas-dispatcher',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
}
