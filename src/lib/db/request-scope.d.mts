export interface RequestScope {
  resources: Map<unknown, unknown>;
  closed: boolean;
  track<T>(promise: Promise<T>): Promise<T>;
  onClose(fn: () => unknown | Promise<unknown>): void;
}
export function currentRequestScope(): RequestScope | undefined;
export function isWorkerRuntime(): boolean;
export function trackRequestTask<T>(promise: Promise<T>): Promise<T>;
export function runScopedFetch<E, C>(handler: (request: Request, env: E, ctx: C) => Response | Promise<Response>, request: Request, env: E, ctx: C): Promise<Response>;
