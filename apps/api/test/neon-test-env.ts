/** Live integration tests are destructive to their test target. Never infer a
 * target from the app's runtime environment or read the checkout's .env. */
export interface NeonTestConfig { databaseUrl: string; authBase: string | null }

function checkedUrl(raw: string | undefined, name: string, protocols: readonly string[]): URL {
  if (!raw) throw new Error(`${name} is required when PLAYBALL_NEON_TESTS=1`);
  let result: URL;
  try { result = new URL(raw); } catch { throw new Error(`Invalid ${name}`); }
  if (!protocols.includes(result.protocol) || !result.hostname) throw new Error(`Invalid ${name}`);
  return result;
}

/** Pooled and direct endpoints can address the same DB. Credentials/options
 * are intentionally excluded from the comparison. A distinct URL alone is
 * not proof of a disposable branch; the operator must verify that separately. */
const databaseIdentity = (url: URL) => `${url.hostname.replace(/-pooler(?=\.)/i, '')}:${url.port || '5432'}${url.pathname}`;

export function neonTestConfig(requireAuth: boolean, env: NodeJS.ProcessEnv = process.env): NeonTestConfig | null {
  if (env.PLAYBALL_NEON_TESTS !== '1') return null;
  if (env.NODE_ENV === 'production') throw new Error('Live Neon integration tests are forbidden in production');
  const databaseUrl = env.PLAYBALL_NEON_TEST_DATABASE_URL;
  const database = checkedUrl(databaseUrl, 'PLAYBALL_NEON_TEST_DATABASE_URL', ['postgres:', 'postgresql:']);
  if (database.pathname.length <= 1) throw new Error('PLAYBALL_NEON_TEST_DATABASE_URL must name a dedicated test database');
  for (const runtime of [env.DATABASE_URL, env.DATABASE_URL_DIRECT]) {
    if (runtime && databaseIdentity(checkedUrl(runtime, 'runtime database URL', ['postgres:', 'postgresql:'])) === databaseIdentity(database)) {
      throw new Error('Live Neon integration tests must not target the runtime database');
    }
  }
  const rawAuth = env.PLAYBALL_NEON_TEST_AUTH_BASE_URL;
  if (!requireAuth && !rawAuth) return { databaseUrl: databaseUrl!, authBase: null };
  const auth = checkedUrl(rawAuth, 'PLAYBALL_NEON_TEST_AUTH_BASE_URL', ['https:']);
  if (auth.username || auth.password || auth.search || auth.hash) throw new Error('Invalid PLAYBALL_NEON_TEST_AUTH_BASE_URL');
  if (env.NEON_AUTH_BASE_URL && checkedUrl(env.NEON_AUTH_BASE_URL, 'runtime auth URL', ['https:']).origin === auth.origin) {
    throw new Error('Live Neon authentication tests must not target the runtime auth provider');
  }
  return { databaseUrl: databaseUrl!, authBase: auth.href.replace(/\/+$/, '') };
}
