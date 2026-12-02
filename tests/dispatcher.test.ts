import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../dispatcher/worker.js';

const env = {
  GITHUB_TOKEN: 'test-token',
  REPOSITORY: 'owner/contract-atlas',
  WORKFLOW: 'refresh.yml',
  BRANCH: 'main',
};

function mockFetch(response: Response) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function runScheduled() {
  let pending: Promise<unknown> | undefined;
  const ctx = { waitUntil: (promise: Promise<unknown>) => { pending = promise; } };
  await worker.scheduled({}, env, ctx);
  return pending;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('dispatcher scheduled trigger', () => {
  it('asks GitHub to start the refresh workflow on the configured branch', async () => {
    const fetchMock = mockFetch(new Response(null, { status: 204 }));
    await runScheduled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.github.com/repos/owner/contract-atlas/actions/workflows/refresh.yml/dispatches');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ ref: 'main' });
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer test-token');
    expect(headers.Accept).toBe('application/vnd.github+json');
    expect(headers['User-Agent']).toBe('contract-atlas-dispatcher');
    expect(headers['X-GitHub-Api-Version']).toBe('2022-11-28');
  });

  it('fails the cron run with the GitHub status and message when the dispatch is refused', async () => {
    mockFetch(new Response('{"message":"Bad credentials"}', { status: 401 }));
    await expect(runScheduled()).rejects.toThrow('Workflow dispatch failed with HTTP 401: {"message":"Bad credentials"}');
  });
});

describe('dispatcher status route', () => {
  it('reports the latest run of the workflow', async () => {
    const fetchMock = mockFetch(Response.json({
      workflow_runs: [{ status: 'completed', conclusion: 'success', event: 'workflow_dispatch', run_started_at: '2026-12-02T06:07:00Z', id: 1 }],
    }));
    const response = await worker.fetch(new Request('https://dispatcher.example/status'), env);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.github.com/repos/owner/contract-atlas/actions/workflows/refresh.yml/runs?per_page=1');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'completed', conclusion: 'success', event: 'workflow_dispatch', startedAt: '2026-12-02T06:07:00Z' });
  });

  it('says there are no runs when the workflow has never run', async () => {
    mockFetch(Response.json({ total_count: 0, workflow_runs: [] }));
    const response = await worker.fetch(new Request('https://dispatcher.example/status'), env);
    expect(await response.json()).toEqual({ status: 'none' });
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
  const workflow = readFileSync(new URL('../.github/workflows/refresh.yml', import.meta.url), 'utf8');

  it('fires every two hours and points at this repository and workflow', () => {
    expect(config.main).toBe('worker.js');
    expect(config.triggers.crons).toEqual(['7 */2 * * *']);
    expect(config.vars.REPOSITORY.toLowerCase()).toBe('rohitdurbha/contract-atlas');
    expect(config.vars.BRANCH).toBe('main');
    expect(config.vars.WORKFLOW).toBe('refresh.yml');
  });

  it('targets a workflow that accepts manual dispatches', () => {
    expect(workflow).toMatch(/^\s*workflow_dispatch:/m);
  });
});
