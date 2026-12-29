import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveClientApiBase } from '../src/client-api-base.js';
import { createHttpApi } from '../src/http.js';

const prod = { origin: 'https://app.test', dev: false };
const invalid = { kind: 'invalid' };

test('API configuration distinguishes omitted demo mode from invalid configured addresses', () => {
  assert.deepEqual(resolveClientApiBase(undefined, prod), { kind: 'demo' });
  for (const unsafe of ['', ' ', 'http://api.test', 'http://localhost:3001', 'https://user:placeholder@api.test', 'https://api.test?query=1', 'https://api.test#fragment', 'https://api.test?', 'https://api.test#', '//api.test', '/\\api.test', 'ftp://api.test', 'api.test']) {
    assert.deepEqual(resolveClientApiBase(unsafe, prod), invalid, unsafe);
  }
  assert.deepEqual(resolveClientApiBase('https://api.test/prefix/', prod), { kind: 'api', baseUrl: 'https://api.test/prefix' });
  assert.deepEqual(resolveClientApiBase('/', prod), { kind: 'api', baseUrl: 'https://app.test' });
  assert.deepEqual(resolveClientApiBase('/proxy/', prod), { kind: 'api', baseUrl: 'https://app.test/proxy' });
  assert.deepEqual(resolveClientApiBase('/', { origin: 'http://app.test', dev: false }), invalid);
});

test('development HTTP exception is explicit and loopback-only, including same-origin proxy paths', () => {
  for (const base of ['http://127.0.0.1:3001', 'http://localhost:3001', 'http://[::1]:3001']) {
    assert.deepEqual(resolveClientApiBase(base, { dev: true }), { kind: 'api', baseUrl: base });
    assert.deepEqual(resolveClientApiBase(base, { dev: false }), invalid);
  }
  for (const base of ['http://api.test', 'http://localhost.api.test', 'http://192.168.0.1', 'http://0.0.0.0']) {
    assert.deepEqual(resolveClientApiBase(base, { dev: true }), invalid);
  }
  assert.deepEqual(resolveClientApiBase('/', { origin: 'http://localhost:5173', dev: true }), { kind: 'api', baseUrl: 'http://localhost:5173' });
});

test('HTTP adapter rejects unsafe destinations before reading or transmitting bearer tokens', async t => {
  let tokenReads = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.ok(String(input).endsWith('/api/saves'));
    assert.equal(init?.redirect, 'error');
    return Response.json({ items: [] });
  });
  const getToken = () => { tokenReads++; return 'synthetic.jwt.token'; };
  for (const baseUrl of ['http://api.test', 'http://localhost:3001', 'https://user:placeholder@api.test', 'https://api.test?bad=1', '//api.test']) {
    assert.throws(() => createHttpApi({ baseUrl, getToken }), (err: unknown) => (err as Error).message === 'INVALID_API_BASE');
  }
  assert.throws(() => createHttpApi({ baseUrl: 'http://api.test', getToken, allowLocalHttp: true }), /INVALID_API_BASE/);
  assert.equal(tokenReads, 0);
  assert.equal(fetch.mock.callCount(), 0);
  const api = createHttpApi({ baseUrl: 'https://api.test/', getToken });
  assert.equal((await api.home()).saves.length, 0);
  assert.equal(tokenReads, 1);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0]!.arguments;
  assert.equal(url, 'https://api.test/api/saves');
  assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic.jwt.token');
  assert.equal(init?.redirect, 'error', 'API requests cannot forward data through redirects');
  const devApi = createHttpApi({ baseUrl: 'http://127.0.0.1:3001', getToken, allowLocalHttp: true });
  assert.equal((await devApi.home()).saves.length, 0);
});
