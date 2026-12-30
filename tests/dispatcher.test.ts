import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { sweepFor } from '../dispatcher/worker.js';

const env = {
  GITHUB_TOKEN: 'test-token',
  REPOSITORY: 'owner/contract-atlas',
  WORKFLOW: 'fulltime.yml',
  REFRESH_WORKFLOW: 'refresh.yml',
  BRANCH: 'main',
  FULL_SWEEP_HOURS: '0,8,16',
};

function mockFetch(response: Response) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function runScheduled(scheduledTime = Date.parse('2026-12-02T06:07:00Z')) {
  let pending: Promise<unknown> | undefined;
  const ctx = { waitUntil: (promise: Promise<unknown>) => { pending = promise; } };
  await worker.scheduled({ scheduledTime }, env, ctx);
  return pending;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('dispatcher scheduled trigger', () => {
  it('asks GitHub to start the Full-time workflow with a hot sweep between full sweeps', async () => {
    const fetchMock = mockFetch(new Response(null, { status: 204 }));
    await runScheduled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.github.com/repos/owner/contract-atlas/actions/workflows/fulltime.yml/dispatches');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ ref: 'main', inputs: { sweep: 'hot' } });
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer test-token');
    expect(headers.Accept).toBe('application/vnd.github+json');
    expect(headers['User-Agent']).toBe('contract-atlas-dispatcher');
    expect(headers['X-GitHub-Api-Version']).toBe('2022-11-28');
  });

  it('asks for a full sweep at the full sweep hours', async () => {
    const fetchMock = mockFetch(new Response(null, { status: 204 }));
    await runScheduled(Date.parse('2026-12-02T16:07:00Z'));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ ref: 'main', inputs: { sweep: 'full' } });
  });

  it('picks the sweep by UTC hour', () => {
    expect([0, 2, 8, 10, 16, 22].map(h => sweepFor(Date.UTC(2026, 11, 2, h, 7), env))).toEqual(['full', 'hot', 'full', 'hot', 'full', 'hot']);
    expect(sweepFor(Date.UTC(2026, 11, 2, 4, 7), {})).toBe('hot');
    expect(sweepFor(Date.UTC(2026, 11, 2, 4, 7), { FULL_SWEEP_HOURS: '4' })).toBe('full');
  });

  it('fails the cron run with the GitHub status and message when the dispatch is refused', async () => {
    mockFetch(new Response('{"message":"Bad credentials"}', { status: 401 }));
    await expect(runScheduled()).rejects.toThrow('Workflow dispatch failed with HTTP 401: {"message":"Bad credentials"}');
  });
});

describe('dispatcher status route', () => {
  it('reports the latest run of both workflows', async () => {
    const run = { status: 'completed', conclusion: 'success', event: 'workflow_dispatch', run_started_at: '2026-12-02T06:07:00Z', id: 1 };
    const fetchMock = vi.fn(async (_url: string) => Response.json({ workflow_runs: [run] }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await worker.fetch(new Request('https://dispatcher.example/status'), env);
    expect(fetchMock.mock.calls.map(c => c[0])).toEqual([
      'https://api.github.com/repos/owner/contract-atlas/actions/workflows/fulltime.yml/runs?per_page=1',
      'https://api.github.com/repos/owner/contract-atlas/actions/workflows/refresh.yml/runs?per_page=1',
    ]);
    expect(response.status).toBe(200);
    const one = { status: 'completed', conclusion: 'success', event: 'workflow_dispatch', startedAt: '2026-12-02T06:07:00Z' };
    expect(await response.json()).toEqual({ fulltime: one, refresh: one });
  });

  it('says there are no runs when the workflows have never run', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ total_count: 0, workflow_runs: [] })));
    const response = await worker.fetch(new Request('https://dispatcher.example/status'), env);
    expect(await response.json()).toEqual({ fulltime: { status: 'none' }, refresh: { status: 'none' } });
  });

  it('passes a GitHub error through instead of reporting no runs', async () => {
    mockFetch(Response.json({ message: 'Bad credentials' }, { status: 401 }));
    const response = await worker.fetch(new Request('https://dispatcher.example/status'), env);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ status: 'error', github: 401, message: 'Bad credentials' });
  });

  it('answers 404 on every other path without calling GitHub', async () => {
    const fetchMock = mockFetch(new Response(null, { status: 204 }));
    const response = await worker.fetch(new Request('https://dispatcher.example/'), env);
    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('dispatcher config', () => {
  const config = JSON.parse(readFileSync(new URL('../dispatcher/wrangler.jsonc', import.meta.url), 'utf8'));
  const fulltime = readFileSync(new URL('../.github/workflows/fulltime.yml', import.meta.url), 'utf8');
  const refresh = readFileSync(new URL('../.github/workflows/refresh.yml', import.meta.url), 'utf8');

  it('fires every two hours and points at this repository and workflows', () => {
    expect(config.main).toBe('worker.js');
    expect(config.triggers.crons).toEqual(['7 */2 * * *']);
    expect(config.vars.REPOSITORY.toLowerCase()).toBe('rohitdurbha/contract-atlas');
    expect(config.vars.BRANCH).toBe('main');
    expect(config.vars.WORKFLOW).toBe('fulltime.yml');
    expect(config.vars.REFRESH_WORKFLOW).toBe('refresh.yml');
    expect(config.vars.FULL_SWEEP_HOURS).toBe('0,8,16');
  });

  it('targets a workflow that takes the sweep and always starts the refresh', () => {
    expect(fulltime).toMatch(/^\s*workflow_dispatch:/m);
    expect(fulltime).toMatch(/^\s*sweep:/m);
    expect(fulltime).toContain('FULLTIME_SWEEP: ${{ inputs.sweep');
    expect(fulltime).toMatch(/Deploy through the refresh\n\s*if: \$\{\{ !cancelled\(\) \}\}/);
    expect(fulltime).toContain('gh workflow run refresh.yml --ref main');
  });

  it('keeps both GitHub schedules as backups that step aside after a recent run', () => {
    for (const workflow of [fulltime, refresh]) {
      expect(workflow).toMatch(/^\s*schedule:/m);
      expect(workflow).toContain("needs.due.outputs.run == 'true'");
      expect(workflow).toContain('if [ "$EVENT" = schedule ]');
    }
  });
});
