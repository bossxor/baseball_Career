import assert from 'node:assert/strict';
import test from 'node:test';
import { neonTestConfig } from './neon-test-env.js';

const databaseUrl = 'postgres://test@disposable.example.test/db';
const authBase = 'https://auth-disposable.example.test/branch/auth';
const optIn = { PLAYBALL_NEON_TESTS: '1', PLAYBALL_NEON_TEST_DATABASE_URL: databaseUrl, PLAYBALL_NEON_TEST_AUTH_BASE_URL: authBase };

test('live integration tests ignore ordinary runtime credentials without explicit opt-in', () => {
  const runtime = { DATABASE_URL: 'postgres://runtime@live.example.test/db', NEON_AUTH_BASE_URL: 'https://auth-live.example.test/auth' };
  assert.equal(neonTestConfig(false, runtime), null);
  assert.equal(neonTestConfig(true, { ...runtime, PLAYBALL_NEON_TESTS: '0' }), null);
});

test('live integration tests require their own source and reject production/overlapping targets', () => {
  assert.throws(() => neonTestConfig(false, { PLAYBALL_NEON_TESTS: '1', DATABASE_URL: databaseUrl }), /PLAYBALL_NEON_TEST_DATABASE_URL is required/);
  assert.throws(() => neonTestConfig(true, { ...optIn, PLAYBALL_NEON_TEST_AUTH_BASE_URL: undefined }), /PLAYBALL_NEON_TEST_AUTH_BASE_URL is required/);
  assert.throws(() => neonTestConfig(false, { ...optIn, NODE_ENV: 'production' }), /forbidden in production/);
  assert.throws(() => neonTestConfig(false, { ...optIn, DATABASE_URL_DIRECT: 'postgres://different@disposable-pooler.example.test/db?sslmode=require' }), /runtime database/);
  assert.throws(() => neonTestConfig(true, { ...optIn, NEON_AUTH_BASE_URL: `${new URL(authBase).origin}/other/path` }), /runtime auth provider/);
  assert.throws(() => neonTestConfig(true, { ...optIn, PLAYBALL_NEON_TEST_AUTH_BASE_URL: 'http://insecure.example.test/' }), /Invalid PLAYBALL_NEON_TEST_AUTH_BASE_URL/);
  assert.throws(() => neonTestConfig(false, { ...optIn, PLAYBALL_NEON_TEST_DATABASE_URL: 'not a URL' }), /Invalid PLAYBALL_NEON_TEST_DATABASE_URL/);
});

test('explicit disposable integration targets are accepted without network access', () => {
  assert.deepEqual(neonTestConfig(true, optIn), { databaseUrl, authBase });
  assert.deepEqual(neonTestConfig(false, { ...optIn, PLAYBALL_NEON_TEST_AUTH_BASE_URL: undefined }), { databaseUrl, authBase: null });
});
