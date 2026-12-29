import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { activateClientSession, readToken, retireClientSession, retireVoluntaryClientSession, signOutManagedSession, type ActiveAuthSession } from '../src/auth-session.js';
import { createHttpApi } from '../src/http.js';

function mockStorage(t: TestContext): void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
}
const authRequired = (err: unknown) => (err as { code?: string }).code === 'AUTH_REQUIRED';

test('logout clears and aborts the active local session; a stale callback cannot retire a subsequent login', t => {
  mockStorage(t);
  const active: ActiveAuthSession = { current: null };
  const first = activateClientSession(active, 'managed.jwt.fixture');
  assert.equal(readToken(), first.token);
  assert.equal(retireClientSession(active, first), true);
  assert.equal(active.current, null);
  assert.equal(first.controller.signal.aborted, true);
  assert.equal(readToken(), null);

  // Even identical token text does not make an old adapter current again.
  const second = activateClientSession(active, first.token);
  assert.notEqual(first, second);
  assert.equal(retireClientSession(active, first), false);
  assert.equal(active.current, second);
  assert.equal(readToken(), second.token);
  assert.equal(second.controller.signal.aborted, false);
});

test('voluntary logout replaces the private hash with home; stale or expiry callbacks do not change another route', t => {
  mockStorage(t);
  const active: ActiveAuthSession = { current: null };
  let hash = '#/career/fixture-A';
  const replacements: (string | URL | null | undefined)[] = [];
  const navigation = {
    history: { replaceState(data: unknown, unused: string, url?: string | URL | null) {
      assert.equal(data, null);
      assert.equal(unused, '');
      assert.equal(readToken(), null, 'clear local auth before navigation');
      replacements.push(url);
      hash = String(url);
    } },
    location: { replace(url: string | URL) { assert.fail('history replacement should work: ' + String(url)); } },
  };
  const first = activateClientSession(active, 'managed.jwt.fixture-A');
  assert.equal(retireVoluntaryClientSession(active, first, navigation), true);
  assert.equal(hash, '#/');
  assert.deepEqual(replacements, ['#/']);
  assert.equal(first.controller.signal.aborted, true);
  const second = activateClientSession(active, 'managed.jwt.fixture-B');
  hash = '#/career/fixture-B';
  assert.equal(retireVoluntaryClientSession(active, first, navigation), false);
  assert.equal(hash, '#/career/fixture-B');
  assert.equal(retireClientSession(active, second), true, '401 retirement keeps the retry route');
  assert.equal(hash, '#/career/fixture-B');
});

test('voluntary logout route reset falls back to location.replace without retaining local auth', t => {
  mockStorage(t);
  const active: ActiveAuthSession = { current: null };
  const session = activateClientSession(active, 'managed.jwt.fixture');
  const replacements: (string | URL)[] = [];
  const navigation = {
    history: { replaceState() { throw new Error('synthetic history failure'); } },
    location: { replace(url: string | URL) { replacements.push(url); } },
  };
  assert.equal(retireVoluntaryClientSession(active, session, navigation), true);
  assert.deepEqual(replacements, ['#/']);
  assert.equal(readToken(), null);
  assert.equal(active.current, null);
});

test('managed logout makes a credentialed, bounded HTTPS POST without forwarding bearer tokens or redirects', async t => {
  mockStorage(t);
  const active: ActiveAuthSession = { current: null };
  const first = activateClientSession(active, 'managed.jwt.fixture');
  const requests: { url: string; init?: RequestInit | undefined }[] = [];
  let rejectProvider = false;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), init });
    assert.equal(readToken(), null, 'local logout occurs before awaiting the provider');
    if (rejectProvider) throw new TypeError('synthetic provider outage');
    return Response.json({ success: true });
  });
  assert.equal(retireClientSession(active, first), true);
  await assert.rejects(signOutManagedSession({ authBaseUrl: 'http://auth.test/path', origin: 'https://app.test' }), /INVALID_AUTH_BASE/);
  await assert.rejects(signOutManagedSession({ authBaseUrl: 'https://user:placeholder@auth.test/path', origin: 'https://app.test' }), /INVALID_AUTH_BASE/);
  assert.equal(requests.length, 0);
  await signOutManagedSession({ authBaseUrl: 'https://auth.test/path/', origin: 'https://app.test' });
  assert.equal(requests[0]?.url, 'https://auth.test/path/sign-out');
  assert.equal(requests[0]?.init?.method, 'POST');
  assert.equal(requests[0]?.init?.credentials, 'include');
  assert.equal(requests[0]?.init?.redirect, 'error');
  assert.ok(requests[0]?.init?.signal instanceof AbortSignal);
  assert.equal(new Headers(requests[0]?.init?.headers).get('Authorization'), null);
  rejectProvider = true;
  await assert.rejects(signOutManagedSession({ authBaseUrl: 'https://auth.test/path', origin: 'https://app.test' }));
  assert.equal(active.current, null);
  assert.equal(readToken(), null);
});

test('provider sign-out timeout aborts an unresponsive request instead of blocking login indefinitely', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let sentSignal: AbortSignal | null | undefined;
  t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    sentSignal = init?.signal;
    return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  });
  const pending = signOutManagedSession({ authBaseUrl: 'https://auth.test/path', origin: 'https://app.test' });
  const assertion = assert.rejects(pending, /aborted/);
  t.mock.timers.tick(5000);
  await assertion;
  assert.equal(sentSignal?.aborted, true);
});

test('a late 401 from a retired adapter neither clears a new login nor sends a subsequent request', async t => {
  mockStorage(t);
  const active: ActiveAuthSession = { current: null };
  const first = activateClientSession(active, 'managed.jwt.fixture');
  let reply: ((response: Response) => void) | undefined;
  let started: (() => void) | undefined;
  const didStart = new Promise<void>(resolve => { started = resolve; });
  let calls = 0, staleUnauthorized = 0;
  t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls++;
    if (calls > 1) return Response.json({ items: [] });
    assert.equal(init?.signal, first.controller.signal);
    // Model a response already queued by the browser despite local cancellation.
    return new Promise(resolve => { reply = resolve; started?.(); });
  });
  const oldApi = createHttpApi({ baseUrl: 'https://api.test', getToken: () => first.token, signal: first.controller.signal,
    onUnauthorized: () => { staleUnauthorized++; retireClientSession(active, first); } });
  const oldRequest = oldApi.home();
  await didStart;
  assert.equal(retireClientSession(active, first), true);
  const second = activateClientSession(active, first.token);
  reply?.(Response.json({}, { status: 401 }));
  await assert.rejects(oldRequest, authRequired);
  await assert.rejects(oldApi.home(), authRequired);
  assert.equal(staleUnauthorized, 0);
  assert.equal(calls, 1);
  const newApi = createHttpApi({ baseUrl: 'https://api.test', getToken: () => second.token, signal: second.controller.signal });
  assert.equal((await newApi.home()).saves.length, 0);
  assert.equal(active.current, second);
  assert.equal(readToken(), second.token);
  assert.equal(calls, 2);
});

test('retiring a session aborts its pending readback and stops a chained write after logout', async t => {
  mockStorage(t);
  const active: ActiveAuthSession = { current: null };
  const first = activateClientSession(active, 'managed.jwt.fixture');
  let started: (() => void) | undefined;
  const didStart = new Promise<void>(resolve => { started = resolve; });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls++;
    return new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
      started?.();
    });
  });
  const api = createHttpApi({ baseUrl: 'https://api.test', getToken: () => first.token, signal: first.controller.signal });
  const pending = api.create({ commandId: 'c1', name: 'Fixture', kind: 'HITTER', position: 'CF', throws: 'R', bats: 'L',
    pitchForm: null, archetype: 'BALANCED', focus: ['CONTACT', 'POWER', 'DISCIPLINE', 'RUNNING'] });
  await didStart;
  assert.equal(retireClientSession(active, first), true);
  await assert.rejects(pending, authRequired);
  assert.equal(calls, 1, 'no follow-up seed request is transmitted');
});
