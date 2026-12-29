import test from 'node:test';
import assert from 'node:assert/strict';
import { clearToken, readToken, signInForJwt, writeToken } from '../src/auth-session.js';

test('authentication storage refuses a cached development bearer outside development', t => {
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
  writeToken('dev:fixture');
  assert.equal(readToken(true), 'dev:fixture');
  assert.equal(readToken(), null);
  assert.equal(readToken(true), null, 'unsafe cached token is removed');
  writeToken('managed.jwt.fixture');
  assert.equal(readToken(), 'managed.jwt.fixture');
  clearToken();
  assert.equal(readToken(), null);
});

test('managed auth rejects non-HTTPS destinations and never allows password-bearing redirects', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls: { url: string; options?: RequestInit | undefined }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, options?: RequestInit) => {
    calls.push({ url: String(input), options });
    return Response.json(String(input).endsWith('/token') ? { token: 'managed.jwt.fixture' } : {});
  }) as typeof fetch;
  const input = { origin: 'https://app.test', email: 'fixture@example.test', password: 'synthetic-password' };
  await assert.rejects(signInForJwt({ ...input, authBaseUrl: 'http://auth.test' }), /INVALID_AUTH_BASE/);
  assert.equal(calls.length, 0);
  assert.equal(await signInForJwt({ ...input, authBaseUrl: 'https://auth.test/path/' }), 'managed.jwt.fixture');
  assert.deepEqual(calls.map(x => [x.url, x.options?.redirect, x.options?.credentials]), [
    ['https://auth.test/path/sign-in/email', 'error', 'include'],
    ['https://auth.test/path/token', 'error', 'include'],
  ]);
});
