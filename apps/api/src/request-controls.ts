import type { MiddlewareHandler } from 'hono';
import type { AppVariables } from './auth.js';

type ApiEnvironment = { Variables: AppVariables };

export type RequestControlOptions = {
  /** Requests per authenticated subject per window. Default: 180. */
  maxRequests?: number;
  /** Window duration in milliseconds. Default: 60 seconds. */
  windowMs?: number;
  /** Bound in-memory state; no active entries are evicted. Default: 10,000 subjects. */
  maxSubjects?: number;
  /** Maximum request body bytes for JSON write routes. Default: 64 KiB. */
  maxBodyBytes?: number;
  /** Monotonic clock, injectable for deterministic testing. */
  now?: () => number;
};

type ResolvedOptions = Required<RequestControlOptions>;

function positiveInteger(value: number | undefined, name: string, fallback: number, upper: number): number {
  const raw = process.env[name];
  const parsed = value ?? (raw === undefined ? fallback : /^\d+$/.test(raw) ? Number(raw) : NaN);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > upper) {
    throw new RangeError(`${name} must be an integer from 1 to ${upper}`);
  }
  return parsed;
}

/** Fail fast on invalid configuration; options take precedence over environment values. */
export function resolveRequestControls(options: RequestControlOptions = {}): ResolvedOptions {
  return {
    maxRequests: positiveInteger(options.maxRequests, 'API_MAX_REQUESTS_PER_WINDOW', 180, 100_000),
    windowMs: positiveInteger(options.windowMs, 'API_RATE_LIMIT_WINDOW_MS', 60_000, 3_600_000),
    maxSubjects: positiveInteger(options.maxSubjects, 'API_RATE_LIMIT_MAX_SUBJECTS', 10_000, 50_000),
    maxBodyBytes: positiveInteger(options.maxBodyBytes, 'API_MAX_BODY_BYTES', 65_536, 16 * 1024 * 1024),
    now: options.now ?? (() => performance.now()),
  };
}

type Window = { count: number; endsAt: number };

/** Per-instance fixed window keyed by verified subject, not spoofable forwarded IP headers.
 * Invalid/unauthenticated traffic and aggregate limits across replicas require an upstream
 * trusted gateway or shared limiter. Keep this middleware after authentication.
 */
export function createSubjectRateLimit(options: ResolvedOptions): MiddlewareHandler<ApiEnvironment> {
  const windows = new Map<string, Window>();
  return async (c, next) => {
    const now = options.now();
    const subject = c.get('subject');
    const reject = (endsAt: number) => {
      c.header('Retry-After', String(Math.max(1, Math.ceil((endsAt - now) / 1000))));
      return c.json({ code: 'RATE_LIMITED', messageKey: 'rate.limited', requestId: c.get('requestId') }, 429);
    };
    const current = windows.get(subject);
    if (current && current.endsAt > now) {
      if (current.count >= options.maxRequests) return reject(current.endsAt);
      current.count++;
    } else {
      if (!current && windows.size >= options.maxSubjects) {
        let earliest = Infinity;
        for (const [key, window] of windows) {
          if (window.endsAt <= now) windows.delete(key);
          else earliest = Math.min(earliest, window.endsAt);
        }
        // Never allow a new key to evict an active bucket and reset somebody's limit.
        if (windows.size >= options.maxSubjects) return reject(earliest);
      }
      windows.set(subject, { count: 1, endsAt: now + options.windowMs });
    }
    await next();
  };
}

/** Read and replay a bounded Fetch request stream, even without Content-Length.
 * Buffer growth never exceeds the cap; handlers still use their existing JSON validation.
 * The actual bytes are checked even if a Content-Length header understates the body.
 */
export function createBodyLimit(maxBytes: number): MiddlewareHandler<ApiEnvironment> {
  return async (c, next) => {
    const raw = c.req.raw;
    const limitResponse = () => c.json({ code: 'PAYLOAD_TOO_LARGE', messageKey: 'payload.too.large', requestId: c.get('requestId') }, 413);
    const length = raw.headers.get('Content-Length');
    if (length !== null && /^\d+$/.test(length) && Number(length) > maxBytes) {
      if (raw.body) void raw.body.cancel().catch(() => undefined);
      return limitResponse();
    }
    if (raw.body) {
      const reader = raw.body.getReader();
      let buffer = new Uint8Array(0);
      let total = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const offset = total;
          total += value.byteLength;
          if (total > maxBytes) {
            void reader.cancel().catch(() => undefined);
            return limitResponse();
          }
          if (total > buffer.length) {
            const grown = new Uint8Array(Math.min(maxBytes, Math.max(total, buffer.length * 2)));
            grown.set(buffer.subarray(0, offset));
            buffer = grown;
          }
          buffer.set(value, offset);
        }
      } catch {
        void reader.cancel().catch(() => undefined);
        return c.json({ code: 'INVALID_REQUEST', messageKey: 'invalid.request', requestId: c.get('requestId') }, 400);
      } finally {
        reader.releaseLock();
      }
      // Like Hono's body-limit middleware, replace the consumed raw request with its bounded replay.
      c.req.raw = new Request(raw, { body: buffer.subarray(0, total) });
    }
    await next();
  };
}

/** Browser/API defense-in-depth, including CORS preflights and error responses. */
export const secureApiResponses: MiddlewareHandler<ApiEnvironment> = async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
};

/** Accept bounded opaque correlation ids, not arbitrary text in audit logs or headers. */
export function requestIdOf(value: string | undefined): string {
  return value !== undefined && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : crypto.randomUUID();
}
