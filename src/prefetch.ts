import { QueryClient } from '@tanstack/react-query';
import type { StartupCompany, StartupJob, StartupOverview } from './startup/data';
import type { FullTimeSnapshot } from './fulltime/data';

export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true } } });

async function get<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: path.endsWith('.json') ? 'no-cache' : 'default' });
  if (!response.ok) throw new Error(`The service answered with HTTP ${response.status}.`);
  return response.json() as Promise<T>;
}

// The data each page shows first. Pages read these same queries, so data that
// was fetched ahead of time is on screen the moment a page opens.
export const startupQueries = {
  overview: { queryKey: ['startups', 'overview'], queryFn: () => get<StartupOverview>('/api/startups/overview') },
  companies: { queryKey: ['startups', 'companies'], queryFn: () => get<StartupCompany[]>('/api/startups/companies') },
  jobs: { queryKey: ['startups', 'jobs'], queryFn: () => get<StartupJob[]>('/api/startups/jobs') },
} as const;
export const fulltimeQuery = { queryKey: ['fulltime'], queryFn: () => get<FullTimeSnapshot>('/api/fulltime') } as const;

// Roles are only fetched ahead for a signed-in visitor (or when accounts are
// off), so a visitor who is not signed in never asks for them at all.
async function mayFetchRoles(): Promise<boolean> {
  const auth = await queryClient.fetchQuery({ queryKey: ['auth'], queryFn: async () => { const r = await fetch('/api/auth/me'); return r.ok ? r.json() : { enabled: false, signedIn: false }; }, staleTime: 5 * 60_000 }) as { enabled: boolean; signedIn: boolean };
  return !auth.enabled || auth.signedIn;
}
export async function prefetchSection(section: string): Promise<unknown> {
  if (section !== 'fulltime' && section !== 'startups') return;
  const allowed = await mayFetchRoles();
  if (section === 'fulltime') return allowed ? queryClient.prefetchQuery(fulltimeQuery) : undefined;
  return Promise.all([queryClient.prefetchQuery(startupQueries.overview), ...(allowed ? [queryClient.prefetchQuery(startupQueries.companies), queryClient.prefetchQuery(startupQueries.jobs)] : [])]);
}
