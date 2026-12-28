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
export const fulltimeQuery = { queryKey: ['fulltime'], queryFn: () => get<FullTimeSnapshot>('/fulltime.json') } as const;

export function prefetchSection(section: 'contract' | 'fulltime' | 'startups'): Promise<unknown> {
  if (section === 'fulltime') return queryClient.prefetchQuery(fulltimeQuery);
  if (section === 'startups') return Promise.all([queryClient.prefetchQuery(startupQueries.overview), queryClient.prefetchQuery(startupQueries.companies), queryClient.prefetchQuery(startupQueries.jobs)]);
  return Promise.resolve();
}
