const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Verify the configured TCP target, including a host query override understood
 * by node-postgres. Preserve local development sockets, explicitly configured
 * trusted CA/client certificates, and legacy Neon sslmode=require (upgraded
 * in memory to verify-full). Never write a DSN back to the environment/file.
 */
export function verifiedRuntimeConnectionString(connectionString: string, env: NodeJS.ProcessEnv = process.env): string {
  const production = env.NODE_ENV === 'production';
  // node-postgres also supports local Unix-socket connection strings.
  if (connectionString.startsWith('/')) {
    if (production) throw new Error('Production PostgreSQL runtime requires an explicit verified TLS URL');
    return connectionString;
  }

  let url: URL;
  let host: string;
  try {
    url = new URL(connectionString);
    // pg-connection-string treats a nonempty host query parameter as authoritative.
    const overrides = url.searchParams.getAll('host');
    if (overrides.length > 1) throw new Error('ambiguous host');
    host = (overrides[0] || decodeURIComponent(url.hostname) || env.PGHOST || 'localhost').toLowerCase();
  } catch {
    throw new Error('Invalid PostgreSQL runtime URL; configure an explicit database connection');
  }
  if (url.protocol === 'socket:' || host.startsWith('/')) {
    if (production) throw new Error('Production PostgreSQL runtime requires an explicit verified TLS URL');
    return connectionString;
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hash) {
    throw new Error('Invalid PostgreSQL runtime URL; configure a postgres:// or postgresql:// connection');
  }

  const modes = url.searchParams.getAll('sslmode');
  const toggles = url.searchParams.getAll('ssl');
  if (modes.length > 1 || toggles.length > 1) throw new Error('Ambiguous PostgreSQL runtime TLS options');
  for (const key of url.searchParams.keys()) {
    if (['sslmode', 'ssl', 'host'].includes(key.toLowerCase()) && !['sslmode', 'ssl', 'host'].includes(key)) {
      throw new Error('Ambiguous PostgreSQL runtime URL option casing');
    }
  }
  const mode = modes[0];
  const toggle = toggles[0];
  if (mode !== undefined && !['require', 'verify-full', 'disable'].includes(mode)) {
    throw new Error('Unsafe PostgreSQL runtime sslmode; use verify-full');
  }
  if (toggle !== undefined && !['true', '1', 'false', '0'].includes(toggle)) {
    throw new Error('Unsafe PostgreSQL runtime ssl option; use verified TLS');
  }

  const requireTls = production || !LOOPBACK.has(host);
  const explicitPlaintext = mode === 'disable' || toggle === 'false' || toggle === '0';
  const explicitTls = mode === 'require' || mode === 'verify-full' || toggle === 'true' || toggle === '1'
    || url.searchParams.has('sslrootcert') || url.searchParams.has('sslcert') || url.searchParams.has('sslkey')
    || url.searchParams.get('sslnegotiation') === 'direct';
  const envTls = env.PGSSLMODE === 'verify-full' || env.PGSSLMODE === 'require' || env.PGSSLNEGOTIATION === 'direct';

  if (explicitPlaintext && (requireTls || explicitTls)) {
    throw new Error('Plaintext PostgreSQL runtime is allowed only for local non-production development');
  }
  const tls = explicitTls || (!explicitPlaintext && envTls);
  if (requireTls && !tls) {
    throw new Error('Remote or production PostgreSQL runtime requires sslmode=verify-full');
  }

  if (tls) {
    if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
      throw new Error('PostgreSQL runtime TLS certificate verification must not be disabled');
    }
    // The installed pg treats require as verify-full, but libpq-compatible mode
    // and future pg versions may not. Pin strict mode, preserve trusted CA files.
    url.searchParams.delete('ssl');
    url.searchParams.set('sslmode', 'verify-full');
    return url.href;
  }

  // Loopback developer connections can be plaintext, but an environment
  // setting that asks to disable verification is not silently accepted.
  if (env.PGSSLMODE !== undefined && ['no-verify', 'prefer', 'verify-ca', 'allow'].includes(env.PGSSLMODE) && !explicitPlaintext) {
    throw new Error('Unsafe PostgreSQL runtime PGSSLMODE; use verify-full or explicit local sslmode=disable');
  }
  if (explicitPlaintext && toggle !== undefined) {
    // Preserve the intended local plaintext connection without relying on how
    // the driver's parser interprets string-valued ssl=false.
    url.searchParams.delete('ssl');
    url.searchParams.set('sslmode', 'disable');
    return url.href;
  }
  return connectionString;
}
