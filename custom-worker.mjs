// OpenNext creates this module during cf:build; never commit .open-next.
import handler from './.open-next/worker.js';
import { runScopedFetch } from './src/lib/db/request-scope.mjs';

// Keep the existing ISR Durable Object export and migration intact.
export { DOQueueHandler } from './.open-next/worker.js';

globalThis[Symbol.for('iiev.worker.runtime')] = true;

const worker = {
  fetch(request, env, ctx) {
    return runScopedFetch(handler.fetch.bind(handler), request, env, ctx);
  },
};

export default worker;
