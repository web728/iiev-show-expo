import { AsyncLocalStorage } from 'node:async_hooks';

// OpenNext can bundle middleware and server code separately. Share only the ALS
// instance, never a connection or pending promise, across those module copies.
const key = Symbol.for('iiev.request-scope.v1');
const storage = globalThis[key] ??= new AsyncLocalStorage();

export function currentRequestScope() { return storage.getStore(); }
export function isWorkerRuntime() {
  return globalThis[Symbol.for('iiev.worker.runtime')] === true || globalThis.navigator?.userAgent === 'Cloudflare-Workers';
}

export function trackRequestTask(promise) {
  const scope = currentRequestScope();
  if (scope) scope.track(promise);
  return promise;
}

function newScope() {
  const pending = new Set();
  const cleanup = [];
  return {
    resources: new Map(),
    closed: false,
    track(promise) {
      const task = Promise.resolve(promise);
      pending.add(task);
      // Observe both outcomes without replacing the original promise.
      task.then(() => pending.delete(task), () => pending.delete(task));
      return task;
    },
    onClose(fn) { cleanup.push(fn); },
    async close() {
      // Tasks may register additional tasks while they are running.
      while (pending.size) await Promise.allSettled([...pending]);
      this.closed = true;
      const results = await Promise.allSettled(cleanup.reverse().map(fn => Promise.resolve().then(fn)));
      if (results.some(result => result.status === 'rejected')) console.warn('[request] resource cleanup failed');
      this.resources.clear();
    },
  };
}

// Keep resources alive through streaming SSR and Next.js after()/waitUntil work.
// Never use a previous request's resources, even when requests overlap.
export function runScopedFetch(handler, request, env, ctx) {
  const scope = newScope();
  return storage.run(scope, async () => {
    const scopedCtx = new Proxy(ctx, {
      get(target, prop) {
        if (prop === 'waitUntil') return promise => target.waitUntil(scope.track(promise));
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    let finishBody;
    const bodyDone = new Promise(resolve => { finishBody = resolve; });
    // Register cleanup before invoking the handler, including on exceptions.
    ctx.waitUntil(bodyDone.then(() => scope.close()));
    try {
      const response = await handler(request, env, scopedCtx);
      if (!response.body || response.status === 101) {
        finishBody();
        return response;
      }
      const reader = response.body.getReader();
      const body = new ReadableStream({
        pull(controller) {
          return storage.run(scope, async () => {
            try {
              const result = await reader.read();
              if (result.done) { controller.close(); finishBody(); }
              else controller.enqueue(result.value);
            } catch (error) { controller.error(error); finishBody(); }
          });
        },
        cancel(reason) {
          return storage.run(scope, async () => {
            try { await reader.cancel(reason); }
            finally { finishBody(); }
          });
        },
      });
      // Preserve headers/status; only the body lifecycle is wrapped.
      return new Response(body, response);
    } catch (error) {
      finishBody();
      throw error;
    }
  });
}
