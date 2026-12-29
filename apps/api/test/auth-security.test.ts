import assert from 'node:assert/strict';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { authAllowedSubjects, createTestDb, seedAllowedSubject } from '@playball/db';
import { createApp } from '../src/app.js';
import { normalizeAuthOptions, serverAuthHostname } from '../src/auth.js';

const provider = 'https://issuer.example.test';
const authBase = `${provider}/playball/auth`;
const subject = 'auth-security-subject';

test('auth configuration denies unsafe production or network-exposed dev bearer', () => {
  assert.deepEqual(normalizeAuthOptions({}, {}), { allowDevBearer: false });
  assert.throws(() => normalizeAuthOptions({}, { NODE_ENV: 'production', AUTH_MODE: 'dev' }), /forbidden in production/);
  assert.throws(() => normalizeAuthOptions({ allowDevBearer: true }, { NODE_ENV: 'production' }), /forbidden in production/);

  const dev = normalizeAuthOptions({}, { AUTH_MODE: 'dev' });
  assert.equal(serverAuthHostname(dev, {}), '127.0.0.1');
  assert.equal(serverAuthHostname(dev, { HOST: '::1' }), '::1');
  assert.throws(() => serverAuthHostname(dev, { HOST: '0.0.0.0' }), /loopback-only HOST/);
  assert.throws(() => serverAuthHostname(dev, { HOST: '192.0.2.1' }), /loopback-only HOST/);
  assert.throws(() => serverAuthHostname({ allowDevBearer: false }, { NODE_ENV: 'production' }), /Production requires Managed Auth/);
  assert.equal(serverAuthHostname({ neonAuthBaseUrl: authBase }, { NODE_ENV: 'production' }), '0.0.0.0');
});

test('auth provider config requires HTTPS and rejects credentials, query, fragment and malformed URL', () => {
  assert.deepEqual(normalizeAuthOptions({}, { NEON_AUTH_BASE_URL: ` ${authBase}/ ` }), {
    allowDevBearer: false,
    neonAuthBaseUrl: authBase,
  });
  for (const value of ['http://issuer.example.test/auth', 'https://user:placeholder@issuer.example.test/auth', `${authBase}?query=value`, `${authBase}#fragment`, 'not-a-url']) {
    assert.throws(() => normalizeAuthOptions({ neonAuthBaseUrl: value }, {}), /NEON_AUTH_BASE_URL/);
  }
  assert.throws(() => createApp({ auth: { neonAuthBaseUrl: 'not-a-url' } }), /NEON_AUTH_BASE_URL/);
});

test('API accepts only valid, unexpired, correctly scoped JWTs and active allowlist subjects', async t => {
  // A local key and mocked public JWKS response prove signature/claim validation without touching Neon.
  const { publicKey, privateKey } = await generateKeyPair('EdDSA');
  const otherKey = (await generateKeyPair('EdDSA')).privateKey;
  const jwk = { ...await exportJWK(publicKey), alg: 'EdDSA', kid: 'test-key', use: 'sig' };
  const fetch = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    assert.equal(url, `${authBase}/.well-known/jwks.json`);
    return Response.json({ keys: [jwk] });
  });
  const { db, client } = await createTestDb();
  try {
    await seedAllowedSubject(db, subject);
    const app = createApp({ db, auth: { neonAuthBaseUrl: `${authBase}/`, allowDevBearer: false } });
    const claims: JWTPayload = {
      iss: provider,
      aud: provider,
      sub: subject,
      exp: Math.floor(Date.now() / 1000) + 600,
    };
    const sign = (payload: JWTPayload, key = privateKey) => new SignJWT(payload)
      .setProtectedHeader({ alg: 'EdDSA', kid: 'test-key' })
      .sign(key);
    const request = (token: string) => app.request('/api/saves', { headers: { Authorization: `Bearer ${token}` } });
    const token = await sign(claims);
    assert.equal((await request(token)).status, 200);
    assert.equal(fetch.mock.callCount(), 1);
    const missingExp = { ...claims };
    delete missingExp.exp;
    const missingSub = { ...claims };
    delete missingSub.sub;
    const missingAud = { ...claims };
    delete missingAud.aud;
    const invalidTokens = [
      await sign({ ...claims, aud: 'https://other-api.example.test' }),
      await sign(missingAud),
      await sign({ ...claims, iss: 'https://other-issuer.example.test' }),
      await sign(missingExp),
      await sign({ ...claims, exp: 1 }),
      await sign(missingSub),
      await sign({ ...claims, sub: '   ' }),
      await sign({ ...claims, banned: true }),
      await sign(claims, otherKey),
      await sign({ ...claims, sub: 'not-allowlisted' }),
      `dev:${subject}`,
      'not-a-jwt',
    ];
    for (const invalid of invalidTokens) {
      assert.equal((await request(invalid)).status, 401);
    }
    await db.update(authAllowedSubjects).set({ status: 'REVOKED' }).where(eq(authAllowedSubjects.subject, subject));
    assert.equal((await request(token)).status, 401);
  } finally {
    await client.close();
  }
});

test('development bearer works only with explicit opt-in and an active allowlist entry', async () => {
  const { db, client } = await createTestDb();
  try {
    await seedAllowedSubject(db, subject);
    const headers = { Authorization: `Bearer dev:${subject}` };
    assert.equal((await createApp({ db, auth: { allowDevBearer: false } }).request('/api/saves', { headers })).status, 401);
    const local = createApp({ db, auth: { allowDevBearer: true } });
    assert.equal((await local.request('/api/saves', { headers })).status, 200);
    await db.update(authAllowedSubjects).set({ status: 'REVOKED' }).where(eq(authAllowedSubjects.subject, subject));
    assert.equal((await local.request('/api/saves', { headers })).status, 401);
  } finally {
    await client.close();
  }
});
