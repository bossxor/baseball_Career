import assert from 'node:assert/strict';
import test from 'node:test';
import { createPool } from '@playball/db';
import { EventEmitter } from 'node:events';
import { monitorPool } from '../src/pool-lifecycle.js';

test('actual pg Pool idle error is handled without raw details, bounded, and close is idempotent (no connection)', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // Construct a real pool, but never connect/query any database.
  const pool = createPool('postgresql://fixture:fixture@127.0.0.1:5432/fixture');
  const events: unknown[] = [];
  const close = monitorPool(pool, { windowMs: 10_000, emit: e => { events.push(e); } });
  assert.equal(pool.listenerCount('error'), 1);
  for (let i = 0; i < 25; i++) {
    assert.doesNotThrow(() => pool.emit('error', new Error('fixture provider private details')));
  }
  assert.deepEqual(events, []);
  t.mock.timers.tick(10_000);
  assert.deepEqual(events, [{ event: 'db.idle_connection_error', count: 25 }]);
  assert.doesNotThrow(() => pool.emit('error', new Error('fixture private shutdown details')));
  const first = close();
  assert.equal(close(), first);
  await first;
  assert.deepEqual(events, [{ event: 'db.idle_connection_error', count: 25 }, { event: 'db.idle_connection_error', count: 1 }]);
});

test('rejected pool close and failing observer never become unhandled rejection', async () => {
  const pool = Object.assign(new EventEmitter(), { end: async () => { throw new Error('fixture close details'); } });
  const events: unknown[] = [];
  const close = monitorPool(pool as unknown as Parameters<typeof monitorPool>[0], { emit: e => { events.push(e); throw new Error('fixture sink failure'); } });
  await assert.doesNotReject(close());
  assert.deepEqual(events, [{ event: 'db.pool_close_failed', count: 1 }]);
});
