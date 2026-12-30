// Free Cloudflare Worker that starts the site's refresh cycle on time.
//
// GitHub runs scheduled workflows on a best-effort basis and drops many of
// them when its queue is busy, so the two-hour schedule ran only a few times
// a day. Cloudflare cron triggers fire on time on the free plan, so every hour
// this worker asks GitHub to start the Full-time workflow. When that finishes
// it always starts the refresh, which collects the contract and startup roles
// and publishes the site once. All three feeds therefore refresh every hour,
// and one cycle takes about half an hour.
//
// Every run reads all of the about 4,800 Full-time boards, so a new role
// reaches the site within one cycle wherever it is posted. The collector reads
// Greenhouse gently and waits as long as a board asks, which keeps twenty four
// runs a day polite. The worker uses a few milliseconds of CPU, well inside the
// free plan.
//
// Secrets (set with `npx wrangler secret put GITHUB_TOKEN`):
//   GITHUB_TOKEN  fine-grained token with Actions read and write on this repo
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(dispatch(env));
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

async function dispatch(env) {
  const response = await github(env, `actions/workflows/${env.WORKFLOW}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: env.BRANCH, inputs: { sweep: 'full' } }),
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
