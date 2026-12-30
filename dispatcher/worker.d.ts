export interface DispatcherEnv {
  GITHUB_TOKEN: string;
  REPOSITORY: string;
  WORKFLOW: string;
  REFRESH_WORKFLOW?: string;
  BRANCH: string;
}

declare const worker: {
  scheduled(event: { scheduledTime?: number } | undefined, env: DispatcherEnv, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<void>;
  fetch(request: Request, env: DispatcherEnv): Promise<Response>;
};

export default worker;
