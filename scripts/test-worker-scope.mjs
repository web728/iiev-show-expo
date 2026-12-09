import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { currentRequestScope, runScopedFetch, trackRequestTask } from '../src/lib/db/request-scope.mjs';

function context() {
  const tasks = [];
  return {
    tasks,
    ctx: { waitUntil(promise) { tasks.push(promise); }, passThroughOnException() {} },
    async drained() {
      for (let i = 0; i < tasks.length; i++) await tasks[i];
    },
  };
}
const request = () => new Request('https://test.invalid/');

test('concurrent and sequential requests have distinct resources; background work finishes before cleanup', async () => {
  const scopes = [];
  const closed = [];
  const crossBundle = await import('../src/lib/db/request-scope.mjs?second-module-copy');
  async function handler(req, env, ctx) {
    const scope = currentRequestScope();
    assert.equal(crossBundle.currentRequestScope(), scope);
    scopes.push(scope);
    scope.resources.set('connection', env.id);
    scope.onClose(() => closed.push(env.id));
    ctx.waitUntil((async () => {
      await delay(15);
      assert.equal(currentRequestScope().resources.get('connection'), env.id);
      assert.equal(scope.closed, false);
      ctx.waitUntil((async () => {
        await delay(5);
        assert.equal(currentRequestScope(), scope);
        assert.equal(scope.closed, false);
      })());
    })());
    await delay(2);
    assert.equal(currentRequestScope(), scope);
    return new Response(env.id);
  }
  async function invoke(id) {
    const c = context();
    const response = await runScopedFetch(handler, request(), { id }, c.ctx);
    assert.equal(await response.text(), id);
    await c.drained();
  }
  await Promise.all([invoke('a'), invoke('b')]);
  await invoke('c');
  assert.equal(new Set(scopes).size, 3);
  assert.equal(closed.length, 3);
  assert.ok(scopes.every(scope => scope.closed && scope.resources.size === 0));
  assert.equal(currentRequestScope(), undefined);
});

test('streamed responses retain scope and close after the last byte', async () => {
  const c = context();
  let closed = false;
  const response = await runScopedFetch(async () => {
    const scope = currentRequestScope();
    scope.onClose(() => { closed = true; });
    return new Response(new ReadableStream({
      async start(controller) {
        controller.enqueue(new TextEncoder().encode('a'));
        await delay(10);
        assert.equal(currentRequestScope(), scope);
        assert.equal(closed, false);
        controller.enqueue(new TextEncoder().encode('b'));
        controller.close();
      },
    }), { status: 201, headers: { 'x-test': 'kept' } });
  }, request(), {}, c.ctx);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('x-test'), 'kept');
  assert.equal(await response.text(), 'ab');
  await c.drained();
  assert.equal(closed, true);
});

test('tracked tasks are drained and resources are released on handler failure', async () => {
  const c = context();
  let finished = false;
  let closed = false;
  await assert.rejects(runScopedFetch(async () => {
    const scope = currentRequestScope();
    trackRequestTask(delay(5).then(() => { finished = true; }));
    scope.onClose(() => { assert.equal(finished, true); closed = true; });
    throw new Error('expected failure');
  }, request(), {}, c.ctx), /expected failure/);
  await c.drained();
  assert.equal(closed, true);
});

test('cancellation releases resources; no-body response is preserved', async () => {
  const c = context();
  let released = false;
  const response = await runScopedFetch(async () => {
    currentRequestScope().onClose(() => { released = true; });
    return new Response(new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array([1])); } }));
  }, request(), {}, c.ctx);
  await response.body.cancel();
  await c.drained();
  assert.equal(released, true);
  const d = context();
  const original = new Response(null, { status: 204 });
  assert.equal(await runScopedFetch(async () => original, request(), {}, d.ctx), original);
  await d.drained();
});
