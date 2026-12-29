import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { createTestDb, privateFiles, seedAllowedSubject } from '@playball/db';
import { createApp } from '../src/app.js';
import { createSecurityEventObserver, resolveSecurityEventOptions, type SecurityEventSummary } from '../src/security-events.js';

const windowMs = 10_000;
const markers = ['synthetic-subject-private', 'synthetic-token-private', 'synthetic-body-private', 'synthetic-path-private', 'synthetic-request-id-private', '192.0.2.42'];

function assertStatusOnly(summary: SecurityEventSummary): void {
  const serialized = JSON.stringify(summary);
  for (const marker of markers) assert.equal(serialized.includes(marker), false);
  assert.deepEqual(Object.keys(summary).sort(), ['counts', 'event', 'level', 'saturated', 'total', 'warnThreshold', 'windowMs']);
  assert.deepEqual(Object.keys(summary.counts).sort(), ['authRejected', 'forbidden', 'other4xx', 'payloadRejected', 'serverErrors', 'throttled']);
}
function fakeStatusApp(options: Parameters<typeof createSecurityEventObserver>[0]) {
  const app = new Hono();
  app.use('*', createSecurityEventObserver(options));
  app.all('/:status/*', c => new Response('unchanged', { status: Number(c.req.param('status')) }));
  return app;
}

test('security event config is enabled by default only in production, bounded and explicitly overridable', () => {
  assert.equal(resolveSecurityEventOptions({}, {}).enabled, false);
  const prod = resolveSecurityEventOptions({}, { NODE_ENV: 'production' });
  assert.equal(prod.enabled, true);
  assert.equal(prod.windowMs, 60_000);
  assert.equal(prod.warnThreshold, 20);
  assert.equal(resolveSecurityEventOptions({}, { NODE_ENV: 'production', API_SECURITY_EVENTS_ENABLED: 'false' }).enabled, false);
  assert.equal(resolveSecurityEventOptions({}, { API_SECURITY_EVENTS_ENABLED: 'true' }).enabled, true);
  assert.equal(resolveSecurityEventOptions({ enabled: true }, { API_SECURITY_EVENTS_ENABLED: 'false' }).enabled, true);
  assert.throws(() => resolveSecurityEventOptions({}, { API_SECURITY_EVENTS_ENABLED: 'yes' }), /API_SECURITY_EVENTS_ENABLED/);
  assert.throws(() => resolveSecurityEventOptions({ windowMs: 9_999 }, {}), /API_SECURITY_EVENTS_WINDOW_MS/);
  assert.throws(() => resolveSecurityEventOptions({ windowMs: Infinity }, {}), /API_SECURITY_EVENTS_WINDOW_MS/);
  assert.throws(() => resolveSecurityEventOptions({ warnThreshold: 0 }, {}), /API_SECURITY_EVENTS_WARN_THRESHOLD/);
});

test('hundreds of failures produce one status-only warning window, reset, and no idle or successful-request noise', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const summaries: SecurityEventSummary[] = [];
  const app = fakeStatusApp({ enabled: true, windowMs, warnThreshold: 20, emit: summary => summaries.push(summary) });
  const fail = async (status: number) => {
    const response = await app.request(`/${status}/${markers[3]}?subject=${markers[0]}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${markers[1]}`, 'Request-ID': markers[4]!, 'X-Forwarded-For': markers[5]! },
      body: markers[2]!,
    });
    assert.equal(response.status, status);
    assert.equal(await response.text(), 'unchanged');
  };
  await fail(200);
  for (let i = 0; i < 250; i++) await fail(401);
  for (const status of [403, 413, 429, 400, 404, 409, 500, 503]) await fail(status);
  assert.equal(summaries.length, 0);
  t.mock.timers.tick(windowMs - 1);
  assert.equal(summaries.length, 0);
  t.mock.timers.tick(1);
  assert.equal(summaries.length, 1);
  assert.deepEqual(summaries[0], {
    event: 'security.api_failure_window', level: 'warn', windowMs, warnThreshold: 20, total: 258, saturated: false,
    counts: { authRejected: 250, forbidden: 1, payloadRejected: 1, throttled: 1, other4xx: 3, serverErrors: 2 },
  });
  assertStatusOnly(summaries[0]!);
  t.mock.timers.tick(windowMs * 5);
  assert.equal(summaries.length, 1);
  await fail(401);
  t.mock.timers.tick(windowMs);
  assert.equal(summaries.length, 2);
  assert.equal(summaries[1]!.level, 'info');
  assert.equal(summaries[1]!.total, 1);
});

test('default logger emits a single structured info or warning record per nonempty window', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const info: unknown[][] = [], warnings: unknown[][] = [];
  t.mock.method(console, 'info', (...args: unknown[]) => { info.push(args); });
  t.mock.method(console, 'warn', (...args: unknown[]) => { warnings.push(args); });
  const app = fakeStatusApp({ enabled: true, windowMs, warnThreshold: 2 });
  assert.equal((await app.request('/401/check')).status, 401);
  assert.deepEqual([info.length, warnings.length], [0, 0]);
  t.mock.timers.tick(windowMs);
  assert.deepEqual([info.length, warnings.length], [1, 0]);
  assert.equal(info[0]!.length, 1);
  const infoSummary = JSON.parse(String(info[0]![0])) as SecurityEventSummary;
  assert.equal(infoSummary.level, 'info');
  assertStatusOnly(infoSummary);
  for (const status of [413, 429, 403]) assert.equal((await app.request(`/${status}/check`)).status, status);
  t.mock.timers.tick(windowMs);
  assert.deepEqual([info.length, warnings.length], [1, 1]);
  assert.equal(warnings[0]!.length, 1);
  const warning = JSON.parse(String(warnings[0]![0])) as SecurityEventSummary;
  assert.equal(warning.level, 'warn');
  assert.equal(warning.total, 3);
  assertStatusOnly(warning);
});

test('disabled observer stays quiet; failed local sink cannot affect later responses or windows', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const disabled = fakeStatusApp({ enabled: false, windowMs, emit: () => { calls++; } });
  assert.equal((await disabled.request('/401/check')).status, 401);
  t.mock.timers.tick(windowMs);
  assert.equal(calls, 0);
  const failingSink = fakeStatusApp({ enabled: true, windowMs, warnThreshold: 1, emit: () => {
    calls++;
    if (calls === 1) throw new Error('synthetic sink outage');
  } });
  assert.equal((await failingSink.request('/403/check')).status, 403);
  assert.doesNotThrow(() => t.mock.timers.tick(windowMs));
  assert.equal(calls, 1);
  assert.equal((await failingSink.request('/429/check')).status, 429);
  t.mock.timers.tick(windowMs);
  assert.equal(calls, 2);
});

test('real protected API statuses 401/403/413/429 are counted once without changing headers, bodies or owner data', async t => {
  const { db, client } = await createTestDb();
  try {
    const ownerA = markers[0]!;
    const ownerB = 'another-synthetic-owner';
    await seedAllowedSubject(db, ownerA);
    await seedAllowedSubject(db, ownerB);
    await db.insert(privateFiles).values({
      id: markers[3]!, ownerId: ownerA, kind: 'BACKUP', status: 'READY', mime: 'application/json', byteSize: 2,
      contentHash: 'fixture-hash', body: '{}', fileName: 'fixture.json', requestId: 'fixture-backup',
    });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const summaries: SecurityEventSummary[] = [];
    const app = createApp({ db, auth: { allowDevBearer: true }, requestControls: { maxRequests: 1, maxBodyBytes: 64 },
      securityEvents: { enabled: true, windowMs, warnThreshold: 4, emit: summary => { summaries.push(summary); } } });
    const unauthorized = await app.request('/api/saves', { headers: { Authorization: `Bearer ${markers[1]}`, 'Request-ID': markers[4]! } });
    const forbidden = await app.request(`/api/files/${markers[3]}`, { headers: { Authorization: `Bearer dev:${ownerB}` } });
    const bodyRejected = await app.request('/api/game-creations', { method: 'POST',
      headers: { Authorization: `Bearer dev:${ownerA}`, 'Content-Type': 'application/json', 'X-Forwarded-For': markers[5]! },
      body: markers[2]!.repeat(10) });
    const throttled = await app.request('/api/saves', { headers: { Authorization: `Bearer dev:${ownerA}` } });
    assert.equal(unauthorized.status, 401);
    assert.equal(unauthorized.headers.get('Request-ID'), markers[4]);
    assert.equal((await unauthorized.json() as { code: string }).code, 'AUTH_REQUIRED');
    assert.equal(forbidden.status, 403);
    assert.equal((await forbidden.json() as { code: string }).code, 'FORBIDDEN');
    assert.equal(bodyRejected.status, 413);
    assert.equal((await bodyRejected.json() as { code: string }).code, 'PAYLOAD_TOO_LARGE');
    assert.equal(throttled.status, 429);
    assert.ok(throttled.headers.get('Retry-After'));
    for (const response of [unauthorized, forbidden, bodyRejected, throttled]) assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(summaries.length, 0);
    t.mock.timers.tick(windowMs);
    assert.equal(summaries.length, 1);
    assert.equal(summaries[0]!.level, 'warn');
    assert.deepEqual(summaries[0]!.counts, { authRejected: 1, forbidden: 1, payloadRejected: 1, throttled: 1, other4xx: 0, serverErrors: 0 });
    assertStatusOnly(summaries[0]!);
  } finally {
    await client.close();
  }
});

test('actual API provider outage emits only one bounded status-only window for 25 failures, with response correlation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const summaries: SecurityEventSummary[] = [];
  const individual: unknown[][] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => { individual.push(args); });
  const db = { select() { throw new Error('synthetic DB secret-marker'); } } as unknown as import('../src/auth.js').AuthDb;
  const app = createApp({ db, auth: { allowDevBearer: true }, securityEvents: {
    enabled: true, windowMs, warnThreshold: 20, emit: summary => summaries.push(summary),
  } });
  for (let i = 0; i < 25; i++) {
    const requestId = markers[4] + '-' + i;
    const response = await app.request('/api/saves', { headers: { Authorization: 'Bearer dev:synthetic-outage', 'Request-ID': requestId } });
    assert.equal(response.status, 500);
    assert.equal(response.headers.get('Request-ID'), requestId);
    assert.deepEqual(await response.json(), { code: 'INTERNAL_ERROR', requestId });
  }
  assert.deepEqual(individual, []);
  assert.equal(summaries.length, 0);
  t.mock.timers.tick(windowMs);
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0]!.counts.serverErrors, 25);
  assert.equal(summaries[0]!.level, 'warn');
  assertStatusOnly(summaries[0]!);
  assert.ok(!JSON.stringify(summaries).includes('secret-marker'));
});
