export interface DispatcherEnv {
  GITHUB_TOKEN: string;
  REPOSITORY: string;
  WORKFLOW: string;
  REFRESH_WORKFLOW?: string;
  BRANCH: string;
  FULL_SWEEP_HOURS?: string;
}

export function sweepFor(time: number, env: Pick<DispatcherEnv, 'FULL_SWEEP_HOURS'>): 'full' | 'hot';

declare const worker: {
  scheduled(event: { scheduledTime?: number } | undefined, env: DispatcherEnv, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<void>;
  fetch(request: Request, env: DispatcherEnv): Promise<Response>;
};

export default worker;
