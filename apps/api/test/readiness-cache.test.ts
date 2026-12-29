import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import type { AuthDb } from '../src/auth.js';

const ready = { status: 'ready', schemaCompatible: true };
const unhealthy = { status: 'not_ready', reason: 'db.query_failed' };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function settleMicrotasks() { await new Promise<void>(resolve => setImmediate(resolve)); }

test('public readiness shares one query across concurrent calls and caches its result for at most two seconds', async () => {
  let now = 100;
  let queries = 0;
  const first = deferred();
  const started = deferred();
  const db = { async execute() { queries++; started.resolve(); await first.promise; } } as unknown as AuthDb;
  const app = createApp({ db, readiness: { now: () => now } });
  const requests = [app.request('/api/ready'), app.request('/api/ready'), app.request('/api/ready')];
  await started.promise;
  await settleMicrotasks();
  assert.equal(queries, 1);
  first.resolve();
  for (const res of await Promise.all(requests)) {
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), ready);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  }
  await settleMicrotasks();
  now += 1999;
  assert.equal((await app.request('/api/ready')).status, 200);
  assert.equal(queries, 1);
  now++;
  assert.equal((await app.request('/api/ready')).status, 200);
  assert.equal(queries, 2);
});

test('failure result is also cached briefly, then a fresh successful probe recovers', async () => {
  let now = 100;
  let queries = 0;
  let fail = true;
  const db = { async execute() { queries++; if (fail) throw new Error('fixture provider error'); } } as unknown as AuthDb;
  const app = createApp({ db, readiness: { now: () => now } });
  const initial = await app.request('/api/ready');
  assert.equal(initial.status, 503);
  assert.deepEqual(await initial.json(), unhealthy);
  assert.equal(initial.headers.get('Cache-Control'), 'no-store');
  await settleMicrotasks();
  fail = false;
  now += 1999;
  assert.equal((await app.request('/api/ready')).status, 503);
  assert.equal(queries, 1);
  now++;
  const recovered = await app.request('/api/ready');
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), ready);
  assert.equal(queries, 2);
});

test('hung readiness responds 503 without fanout; a late successful query is not a cached success', async () => {
  let now = 100;
  let queries = 0;
  const blocked = deferred();
  const db = { async execute() { queries++; if (queries === 1) await blocked.promise; } } as unknown as AuthDb;
  const app = createApp({ db, readiness: { now: () => now, timeoutMs: 10 } });
  const first = await app.request('/api/ready');
  assert.equal(first.status, 503);
  assert.deepEqual(await first.json(), unhealthy);
  now += 2000; // Cache now expired, but DB work has not completed.
  const concurrently = await Promise.all([app.request('/api/ready'), app.request('/api/ready')]);
  assert.deepEqual(concurrently.map(res => res.status), [503, 503]);
  assert.equal(queries, 1);
  blocked.resolve();
  await settleMicrotasks();
  const recovered = await app.request('/api/ready');
  assert.equal(queries, 2, 'late successful result must not overwrite timed-out response/cache');
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), ready);
});

test('public liveness and version never query the database', async () => {
  let queries = 0;
  const db = { async execute() { queries++; } } as unknown as AuthDb;
  const app = createApp({ db });
  assert.equal((await app.request('/api/health')).status, 200);
  assert.equal((await app.request('/api/version')).status, 200);
  assert.equal(queries, 0);
});

test('missing declared table or column is not ready until repaired and cache expires; probe exposes no row data', async () => {
  const { createTestDb } = await import('@playball/db');
  const { db, client } = await createTestDb();
  try {
    let now = 0;
    // Drop/recreate only disposable synthetic test schema objects.
    await client.exec('ALTER TABLE command_receipts RENAME TO command_receipts_hidden');
    const app = createApp({ db, readiness: { now: () => now } });
    const first = await app.request('/api/ready');
    assert.equal(first.status, 503);
    assert.deepEqual(await first.json(), unhealthy);
    await client.exec('ALTER TABLE command_receipts_hidden RENAME TO command_receipts');
    assert.equal((await app.request('/api/ready')).status, 503);
    now += 2000;
    assert.deepEqual(await (await app.request('/api/ready')).json(), ready);
    await client.exec('ALTER TABLE private_files RENAME COLUMN content_hash TO content_hash_hidden');
    now += 2000;
    assert.deepEqual(await (await app.request('/api/ready')).json(), unhealthy);
    await client.exec('ALTER TABLE private_files RENAME COLUMN content_hash_hidden TO content_hash');
    now += 2000;
    assert.deepEqual(await (await app.request('/api/ready')).json(), ready);
  } finally {
    await client.close();
  }
});
