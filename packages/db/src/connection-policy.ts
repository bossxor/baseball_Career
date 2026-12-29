import type { PoolConfig } from 'pg';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const ADDRESS_OVERRIDES = new Set(['host', 'hostaddr', 'port', 'database', 'dbname', 'user', 'password', 'service', 'servicefile', 'connectionstring']);

type ConnectionPlan = {
  pool: PoolConfig;
  target: string;
  database: string;
  username: string;
  drizzleUrl: string;
  tls: boolean;
};

/**
 * An explicit host and database are required so a URL cannot silently fall back
 * to PGHOST/PGDATABASE or target another database through a query override.
 * The existing sslmode=require URL convention is upgraded to verified TLS,
 * regardless of future pg/libpq sslmode interpretation.
 */
export function databaseConnectionPlan(connectionString: string, env: NodeJS.ProcessEnv = process.env): ConnectionPlan {
  let url: URL;
  let database: string;
  let username: string;
  try {
    url = new URL(connectionString);
    database = decodeURI(url.pathname.slice(1));
    username = decodeURIComponent(url.username);
    // Validate percent-encoding without ever logging the URL or its credentials.
    decodeURIComponent(url.password);
  } catch {
    throw new Error('Invalid PostgreSQL connection URL');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.hostname.includes('%') ||
      !database || database.includes('/') || database.includes('\0') || username.includes('\0') || url.hash) {
    throw new Error('PostgreSQL URL must contain an explicit host and database');
  }
  if (url.port && (!/^\d+$/.test(url.port) || Number(url.port) < 1 || Number(url.port) > 65535)) {
    throw new Error('Invalid PostgreSQL port');
  }

  for (const key of url.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (ADDRESS_OVERRIDES.has(lower)) throw new Error('PostgreSQL URL address overrides are not supported');
    // pg-connection-string can replace the entire SSL object when it sees these
    // parameters. Only allow the SSL mode/toggle handled below; trusted private
    // CAs can be supplied via NODE_EXTRA_CA_CERTS instead.
    if ((lower.startsWith('ssl') || lower === 'uselibpqcompat') && key !== 'sslmode' && key !== 'ssl') {
      throw new Error('Unsupported PostgreSQL TLS URL option');
    }
  }
  const modes = url.searchParams.getAll('sslmode');
  const switches = url.searchParams.getAll('ssl');
  if (modes.length > 1 || switches.length > 1) throw new Error('Ambiguous PostgreSQL TLS URL options');
  const mode = modes[0];
  const toggle = switches[0];
  if (mode !== undefined && !['require', 'verify-full', 'disable'].includes(mode)) {
    throw new Error('Unsafe PostgreSQL sslmode; use verify-full');
  }
  if (toggle !== undefined && !['true', '1', 'false', '0'].includes(toggle)) {
    throw new Error('Unsafe PostgreSQL ssl option; use verified TLS');
  }

  const host = url.hostname.toLowerCase();
  const forceTls = env.NODE_ENV === 'production' || !LOOPBACK_HOSTS.has(host);
  const explicitTls = mode === 'require' || mode === 'verify-full' || toggle === 'true' || toggle === '1';
  const explicitPlaintext = mode === 'disable' || toggle === 'false' || toggle === '0';
  if (explicitPlaintext && (forceTls || explicitTls)) throw new Error('Plaintext PostgreSQL is allowed only for local non-production development');
  const tls = forceTls || explicitTls;
  if (tls && env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error('TLS certificate verification must not be disabled');

  // Supplying sslmode or ssl in a connection string overwrites pg's SSL object.
  // Remove both before passing explicit rejectUnauthorized: true to node-postgres.
  url.searchParams.delete('sslmode');
  url.searchParams.delete('ssl');
  const pool = {
    connectionString: url.href,
    ssl: tls ? { rejectUnauthorized: true } : false,
    max: 10,
  };
  // Drizzle Kit accepts a URL; pin verify-full there, not weaker aliases.
  url.searchParams.set('sslmode', tls ? 'verify-full' : 'disable');
  return {
    pool,
    target: `${host}:${url.port || '5432'}/${database}`,
    database,
    username,
    drizzleUrl: url.href,
    tls,
  };
}

/** Shared, fail-closed authorization guard for the two local schema entry points. */
export function requireSchemaMigration(env: NodeJS.ProcessEnv = process.env) {
  if (env.PLAYBALL_SCHEMA_APPLY !== '1') throw new Error('Schema apply requires PLAYBALL_SCHEMA_APPLY=1');
  const directUrl = env.DATABASE_URL_DIRECT?.trim();
  if (!directUrl) throw new Error('Schema apply requires dedicated DATABASE_URL_DIRECT; runtime DATABASE_URL is not a fallback');
  if (env.DATABASE_URL?.trim() === directUrl) throw new Error('Schema apply requires a separate migration connection URL');
  const expected = env.PLAYBALL_SCHEMA_TARGET?.trim();
  if (!expected) throw new Error('Schema apply requires explicit PLAYBALL_SCHEMA_TARGET=host:port/database');
  const plan = databaseConnectionPlan(directUrl, env);
  if (plan.target !== expected) throw new Error('Schema apply target does not match PLAYBALL_SCHEMA_TARGET');
  const parsed = new URL(directUrl);
  if (/(?:^|\.)[^.]*-pooler(?:\.|$)/i.test(parsed.hostname)) {
    throw new Error('Schema apply requires a direct, non-pooled migration endpoint');
  }
  if (!plan.username) throw new Error('Schema apply requires an explicit migration role in DATABASE_URL_DIRECT');
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) && !parsed.password) {
    throw new Error('Remote schema apply requires explicit migration credentials');
  }
  return { directUrl, ...plan };
}
