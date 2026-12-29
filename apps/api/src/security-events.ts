import type { MiddlewareHandler } from 'hono';

const EVENT = 'security.api_failure_window' as const;
const COUNT_CAP = 1_000_000;
function emptyCounts() {
  return { authRejected: 0, forbidden: 0, payloadRejected: 0, throttled: 0, other4xx: 0, serverErrors: 0 };
}
type FailureCounts = ReturnType<typeof emptyCounts>;
export type SecurityEventSummary = Readonly<{
  event: typeof EVENT;
  level: 'info' | 'warn';
  windowMs: number;
  warnThreshold: number;
  total: number;
  saturated: boolean;
  counts: Readonly<FailureCounts>;
}>;

export type SecurityEventOptions = {
  /** On by default in production only; API_SECURITY_EVENTS_ENABLED may override. */
  enabled?: boolean;
  /** Aggregate one nonempty window per active app instance (default 60 seconds, min 10 seconds). */
  windowMs?: number;
  /** Mark a window as warn when the total failure count reaches this value (default 20). */
  warnThreshold?: number;
  /** Optional local sink for trusted integrations/tests. Never receives request context. */
  emit?: (summary: SecurityEventSummary) => void;
};

type ResolvedOptions = Required<SecurityEventOptions>;
function boolSetting(value: boolean | undefined, env: NodeJS.ProcessEnv): boolean {
  if (value !== undefined) return value;
  const raw = env.API_SECURITY_EVENTS_ENABLED;
  if (raw === undefined) return env.NODE_ENV === 'production';
  if (raw !== 'true' && raw !== 'false') throw new RangeError('API_SECURITY_EVENTS_ENABLED must be true or false');
  return raw === 'true';
}
function intSetting(value: number | undefined, env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  const parsed = value ?? (raw === undefined ? fallback : /^\d+$/.test(raw) ? Number(raw) : NaN);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new RangeError(`${name} must be an integer from ${min} to ${max}`);
  }
  return parsed;
}
function localLog(summary: SecurityEventSummary): void {
  if (summary.level === 'warn') console.warn(JSON.stringify(summary));
  else console.info(JSON.stringify(summary));
}
export function resolveSecurityEventOptions(options: SecurityEventOptions = {}, env: NodeJS.ProcessEnv = process.env): ResolvedOptions {
  return {
    enabled: boolSetting(options.enabled, env),
    windowMs: intSetting(options.windowMs, env, 'API_SECURITY_EVENTS_WINDOW_MS', 60_000, 10_000, 3_600_000),
    warnThreshold: intSetting(options.warnThreshold, env, 'API_SECURITY_EVENTS_WARN_THRESHOLD', 20, 1, COUNT_CAP),
    emit: options.emit ?? localLog,
  };
}
function bucket(status: number): keyof FailureCounts | null {
  if (status === 401) return 'authRejected';
  if (status === 403) return 'forbidden';
  if (status === 413) return 'payloadRejected';
  if (status === 429) return 'throttled';
  if (status >= 400 && status <= 499) return 'other4xx';
  if (status >= 500 && status <= 599) return 'serverErrors';
  return null;
}

/** Local, fixed-cardinality, status-only summary, not a per-user intrusion detector.
 * One timer and at most one log per nonempty window; lower bound on window length
 * limits attacker-induced log volume. Counters saturate at COUNT_CAP per category.
 * No request identifiers, subjects, paths, headers, body, IP or token ever enter the sink.
 */
export function createSecurityEventObserver(options: SecurityEventOptions = {}): MiddlewareHandler {
  const cfg = resolveSecurityEventOptions(options);
  if (!cfg.enabled) return async (_c, next) => { await next(); };
  let counts = emptyCounts();
  let saturated = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    const snapshot = counts;
    const wasSaturated = saturated;
    counts = emptyCounts();
    saturated = false;
    timer = undefined;
    const total = Object.values(snapshot).reduce((sum, n) => sum + n, 0);
    if (total === 0) return;
    const summary: SecurityEventSummary = {
      event: EVENT,
      level: total >= cfg.warnThreshold ? 'warn' : 'info',
      windowMs: cfg.windowMs,
      warnThreshold: cfg.warnThreshold,
      total,
      saturated: wasSaturated,
      counts: snapshot,
    };
    // A logging failure never changes a user's API response or crashes the process.
    try { void Promise.resolve(cfg.emit(summary)).catch(() => undefined); } catch { /* local sink unavailable */ }
  };
  const record = (status: number) => {
    const key = bucket(status);
    if (!key) return;
    if (counts[key] < COUNT_CAP) counts[key]++;
    else saturated = true;
    if (timer === undefined) {
      timer = setTimeout(flush, cfg.windowMs);
      // Do not hold the process open for a pending observability window.
      timer.unref?.();
    }
  };
  return async (c, next) => {
    await next();
    try { record(c.res.status); } catch { /* observability must not affect responses */ }
  };
}
