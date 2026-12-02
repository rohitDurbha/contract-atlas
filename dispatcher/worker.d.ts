export interface DispatcherEnv {
  GITHUB_TOKEN: string;
  REPOSITORY: string;
  WORKFLOW: string;
  BRANCH: string;
}

declare const worker: {
  scheduled(event: unknown, env: DispatcherEnv, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<void>;
  fetch(request: Request, env: DispatcherEnv): Promise<Response>;
};

export default worker;
