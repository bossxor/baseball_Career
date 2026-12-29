import { eq } from 'drizzle-orm';
import type { Context, Next } from 'hono';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { authAllowedSubjects, type PlayballDb, type TestDb } from '@playball/db';

export type AuthDb = PlayballDb | TestDb;

export type AppVariables = {
  subject: string;
  requestId: string;
  db: AuthDb;
};

export type AuthOptions = {
  /** Allow Bearer `dev:<subject>` for local/PGlite tests; never production. */
  allowDevBearer?: boolean;
  neonAuthBaseUrl?: string;
};

/** Resolve a trusted auth configuration (never accept provider URLs from requests). */
export function normalizeAuthOptions(options: AuthOptions = {}, env: NodeJS.ProcessEnv = process.env): AuthOptions {
  const allowDevBearer = options.allowDevBearer ?? env.AUTH_MODE === 'dev';
  if (env.NODE_ENV === 'production' && allowDevBearer) {
    throw new Error('Development bearer authentication is forbidden in production');
  }

  const configuredUrl = options.neonAuthBaseUrl ?? env.NEON_AUTH_BASE_URL;
  if (!configuredUrl?.trim()) return { allowDevBearer };
  let url: URL;
  try {
    url = new URL(configuredUrl.trim());
  } catch {
    // Never include the configured value in logs/errors (it could contain userinfo).
    throw new Error('Invalid NEON_AUTH_BASE_URL');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.includes('?') || url.href.includes('#')) {
    throw new Error('NEON_AUTH_BASE_URL must be HTTPS without credentials, query, or fragment');
  }
  return { allowDevBearer, neonAuthBaseUrl: url.href.replace(/\/+$/, '') };
}

/** Enforce the network boundary at the actual Node server entry point. */
export function serverAuthHostname(options: AuthOptions, env: NodeJS.ProcessEnv = process.env): string {
  const hostname = env.HOST?.trim() || (options.allowDevBearer ? '127.0.0.1' : '0.0.0.0');
  if (options.allowDevBearer && !['127.0.0.1', '::1', 'localhost'].includes(hostname.toLowerCase())) {
    throw new Error('Development bearer authentication requires a loopback-only HOST');
  }
  if (env.NODE_ENV === 'production' && (options.allowDevBearer || !options.neonAuthBaseUrl)) {
    throw new Error('Production requires Managed Auth and must not enable development bearer authentication');
  }
  return options.allowDevBearer && hostname.toLowerCase() === 'localhost' ? '127.0.0.1' : hostname;
}

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;
let jwksUrl: string | undefined;

function getJwks(neonAuthBaseUrl: string) {
  const url = `${neonAuthBaseUrl.replace(/\/$/, '')}/.well-known/jwks.json`;
  if (!jwks || jwksUrl !== url) {
    jwks = createRemoteJWKSet(new URL(url));
    jwksUrl = url;
  }
  return jwks;
}

async function resolveSubject(
  authorization: string,
  options: AuthOptions,
): Promise<string | null> {
  const header = authorization.trim();
  const bearer = /^Bearer[ \t]+([^\s,]+)$/i.exec(header);
  if (!bearer) return null;
  const token = bearer[1]!;

  if (options.allowDevBearer) {
    const dev = /^dev:([A-Za-z0-9._:-]{1,128})$/.exec(token);
    if (dev) return dev[1]!;
  }

  if (!options.neonAuthBaseUrl) return null;
  try {
    const issuer = new URL(options.neonAuthBaseUrl).origin;
    const { payload } = await jwtVerify(token, getJwks(options.neonAuthBaseUrl), {
      // Neon uses its Auth URL origin (not full path) for both iss and aud.
      // Require exp explicitly: jose otherwise accepts tokens that omit it.
      issuer,
      audience: issuer,
      requiredClaims: ['exp', 'sub'],
      algorithms: ['EdDSA'],
    });
    return typeof payload.sub === 'string' && payload.sub.trim().length > 0 && payload.banned !== true
      ? payload.sub
      : null;
  } catch {
    return null;
  }
}

export function createRequireAuth(options: AuthOptions) {
  return async function requireAuth(c: Context<{ Variables: AppVariables }>, next: Next) {
    const subject = await resolveSubject(c.req.header('Authorization') ?? '', options);
    if (!subject) {
      return c.json(
        { code: 'AUTH_REQUIRED', messageKey: 'auth.required', requestId: c.get('requestId') },
        401,
      );
    }
    const db = c.get('db');
    const [row] = await db
      .select()
      .from(authAllowedSubjects)
      .where(eq(authAllowedSubjects.subject, subject))
      .limit(1);
    if (!row || row.status !== 'ACTIVE') {
      return c.json(
        { code: 'AUTH_REQUIRED', messageKey: 'auth.forbidden', requestId: c.get('requestId') },
        401,
      );
    }
    c.set('subject', subject);
    await next();
  };
}
