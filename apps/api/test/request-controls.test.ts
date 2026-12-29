import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb, seedAllowedSubject } from '@playball/db';
import { createApp } from '../src/app.js';
import type { AuthDb } from '../src/auth.js';
import { resolveRequestControls } from '../src/request-controls.js';
import { json } from './json.js';

const headers = (subject: string, extra: Record<string, string> = {}) => ({
  Authorization: `Bearer dev:${subject}`,
  'Content-Type': 'application/json',
  ...extra,
});

test('authenticated API quota is per subject, resists forwarded header changes and resets', async () => {
  const { db, client } = await createTestDb();
  try {
    await seedAllowedSubject(db, 'rate-a');
    await seedAllowedSubject(db, 'rate-b');
    let now = 1000;
    const app = createApp({ db, auth: { allowDevBearer: true }, requestControls: {
      maxRequests: 2, windowMs: 2000, now: () => now,
    } });
    const request = (subject: string, extra = {}) => app.request('/api/saves', { headers: headers(subject, extra) });
    assert.equal((await app.request('/api/saves')).status, 401);
    assert.equal((await app.request('/api/health')).status, 200);
    assert.equal((await app.request('/api/saves', { method: 'OPTIONS', headers: {
      Origin: 'https://localhost', 'Access-Control-Request-Method': 'GET',
    } })).status, 204);
    assert.equal((await request('rate-a', { 'X-Forwarded-For': '192.0.2.1' })).status, 200);
    assert.equal((await request('rate-a', { 'X-Forwarded-For': '192.0.2.2' })).status, 200);
    const limited = await request('rate-a', { 'X-Forwarded-For': '192.0.2.3', Origin: 'https://localhost', 'Request-ID': 'rate-retry-1' });
    assert.equal(limited.status, 429);
    assert.deepEqual(await json(limited), { code: 'RATE_LIMITED', messageKey: 'rate.limited', requestId: 'rate-retry-1' });
    assert.equal(limited.headers.get('Retry-After'), '2');
    assert.match(limited.headers.get('Access-Control-Expose-Headers') ?? '', /Retry-After/i);
    assert.equal(limited.headers.get('Request-ID'), 'rate-retry-1');
    assert.equal((await request('rate-b')).status, 200);
    now += 1999;
    assert.equal((await request('rate-a')).status, 429);
    now += 1;
    assert.equal((await request('rate-a')).status, 200);
  } finally {
    await client.close();
  }
});

test('bounded subject map rejects new active buckets instead of evicting and resetting limits', async () => {
  const { db, client } = await createTestDb();
  try {
    await seedAllowedSubject(db, 'bounded-a');
    await seedAllowedSubject(db, 'bounded-b');
    let now = 0;
    const app = createApp({ db, auth: { allowDevBearer: true }, requestControls: {
      maxRequests: 1, maxSubjects: 1, windowMs: 1000, now: () => now,
    } });
    const req = (subject: string) => app.request('/api/saves', { headers: headers(subject) });
    assert.equal((await req('bounded-a')).status, 200);
    assert.equal((await req('bounded-b')).status, 429);
    assert.equal((await req('bounded-a')).status, 429);
    now += 1000;
    assert.equal((await req('bounded-b')).status, 200);
    assert.equal((await req('bounded-a')).status, 429);
  } finally {
    await client.close();
  }
});

test('body cap verifies byte count, including unknown or misleading lengths, before handler writes', async () => {
  const { db, client } = await createTestDb();
  try {
    await seedAllowedSubject(db, 'body-a');
    const maxBodyBytes = 128;
    const app = createApp({ db, auth: { allowDevBearer: true }, requestControls: { maxBodyBytes } });
    const api = '/api/game-creations';
    const payload = JSON.stringify({ creationId: 'body-cap-test', mode: 'CAREER' });
    const oversized = payload + ' '.repeat(maxBodyBytes);
    const declared = await app.request(api, { method: 'POST', headers: headers('body-a', { 'Content-Length': String(oversized.length) }), body: oversized });
    assert.equal(declared.status, 413);
    assert.equal((await json(declared)).code, 'PAYLOAD_TOO_LARGE');
    const understated = await app.request(api, { method: 'POST', headers: headers('body-a', { 'Content-Length': '1' }), body: oversized });
    assert.equal(understated.status, 413);
    const chunks = new TextEncoder().encode(oversized);
    const streamed = new Request(`http://localhost${api}`, {
      method: 'POST', headers: headers('body-a'),
      body: new ReadableStream<Uint8Array>({ start(controller) {
        controller.enqueue(chunks.subarray(0, 64));
        controller.enqueue(chunks.subarray(64));
        controller.close();
      } }),
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    assert.equal((await app.request(streamed)).status, 413);
    const saves = await app.request('/api/saves', { headers: headers('body-a') });
    assert.equal(saves.status, 200);
    assert.equal((await json<{ items: unknown[] }>(saves)).items.length, 0);
    const exact = await app.request(api, { method: 'POST', headers: headers('body-a'), body: payload + ' '.repeat(maxBodyBytes - payload.length) });
    assert.equal(exact.status, 200);
    assert.ok((await json<{ saveId: string }>(exact)).saveId);
  } finally {
    await client.close();
  }
});

test('security headers and opaque request ids cover public, preflight and auth error responses', async () => {
  const { db, client } = await createTestDb();
  try {
    const app = createApp({ db, auth: { allowDevBearer: true } });
    const health = await app.request('/api/health', { headers: { 'Request-ID': 'ok-123' } });
    const preflight = await app.request('/api/saves', { method: 'OPTIONS', headers: {
      Origin: 'https://localhost', 'Access-Control-Request-Method': 'GET',
    } });
    const unauthorized = await app.request('/api/saves', { headers: { 'Request-ID': 'x'.repeat(129) } });
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('Request-ID'), 'ok-123');
    assert.equal(preflight.status, 204);
    assert.equal(unauthorized.status, 401);
    assert.match(unauthorized.headers.get('Request-ID') ?? '', /^[0-9a-f-]{36}$/i);
    assert.equal((await json<{ requestId: string }>(unauthorized)).requestId, unauthorized.headers.get('Request-ID'));
    for (const response of [health, preflight, unauthorized]) {
      assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
      assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
      assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
      assert.match(response.headers.get('Content-Security-Policy') ?? '', /default-src 'none'/);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
    }
  } finally {
    await client.close();
  }
});

test('unexpected provider errors preserve response correlation but do not emit per-request logs', async () => {
  const db = { select() { throw new Error('synthetic-query-detail-do-not-log'); } } as unknown as AuthDb;
  const app = createApp({ db, auth: { allowDevBearer: true }, securityEvents: { enabled: false } });
  const events: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { events.push(args); };
  try {
    const response = await app.request('/api/saves', { headers: headers('example', { 'Request-ID': 'error-1' }) });
    assert.equal(response.status, 500);
    assert.deepEqual(await json(response), { code: 'INTERNAL_ERROR', requestId: 'error-1' });
    assert.deepEqual(events, []);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  } finally {
    console.error = original;
  }
});

test('invalid request-control configurations fail closed', () => {
  assert.throws(() => resolveRequestControls({ maxRequests: 0 }), /API_MAX_REQUESTS_PER_WINDOW/);
  assert.throws(() => resolveRequestControls({ windowMs: 0.5 }), /API_RATE_LIMIT_WINDOW_MS/);
  assert.throws(() => resolveRequestControls({ maxSubjects: Number.MAX_SAFE_INTEGER }), /API_RATE_LIMIT_MAX_SUBJECTS/);
  assert.throws(() => resolveRequestControls({ maxBodyBytes: Infinity }), /API_MAX_BODY_BYTES/);
});
