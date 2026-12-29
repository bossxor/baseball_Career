import { getTableColumns, sql } from 'drizzle-orm';
import { authAllowedSubjects, commandReceipts, gameSaves, privateFiles, profiles } from '@playball/db';
import type { AuthDb } from './auth.js';

type ReadyResult =
  | { code: 200; body: { status: 'ready'; schemaCompatible: true } }
  | { code: 503; body: { status: 'not_ready'; reason: 'db.unavailable' | 'db.query_failed' } };

export type ReadinessOptions = {
  /** Monotonic clock for deterministic TTL tests; defaults to performance.now. */
  now?: () => number;
  /** Time to keep the last probe result internally; default two seconds. */
  cacheMs?: number;
  /** Maximum time to wait for a fresh probe; default two seconds. */
  timeoutMs?: number;
};

const UNAVAILABLE: ReadyResult = { code: 503, body: { status: 'not_ready', reason: 'db.unavailable' } };
const FAILED: ReadyResult = { code: 503, body: { status: 'not_ready', reason: 'db.query_failed' } };
const READY: ReadyResult = { code: 200, body: { status: 'ready', schemaCompatible: true } };

/** Cache both healthy and unhealthy checks briefly and share one in-flight probe. A timed-out
 * probe remains registered until its DB work settles; subsequent callers get its 503 promptly
 * instead of spawning indefinitely many outstanding queries. The underlying DB connection/statement
 * timeout must still be configured by the operator to recover a permanently hung connection.
 */
export function createReadinessProbe(db: AuthDb | undefined, options: ReadinessOptions = {}): () => Promise<ReadyResult> {
  const now = options.now ?? (() => performance.now());
  const cacheMs = options.cacheMs ?? 2000;
  const timeoutMs = options.timeoutMs ?? 2000;
  if (!Number.isSafeInteger(cacheMs) || cacheMs < 0 || cacheMs > 2000) throw new RangeError('Invalid readiness cache duration');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2000) throw new RangeError('Invalid readiness timeout');
  let cache: { result: ReadyResult; expiresAt: number } | undefined;
  let active: Promise<ReadyResult> | undefined;

  return () => {
    if (!db) return Promise.resolve(UNAVAILABLE);
    if (cache && now() < cache.expiresAt) return Promise.resolve(cache.result);
    if (active) return active;

    // One structural probe checks connectivity, SELECT privileges and every currently declared
    // table/column. LIMIT 0 ensures no row contents are read or returned. This is not proof
    // of exact column types, constraints, migration history, or runtime write privileges.
    const probe = (async (): Promise<ReadyResult> => {
      try {
        const tables = [profiles, authAllowedSubjects, gameSaves, commandReceipts, privateFiles];
        const columns = tables.flatMap(table => Object.values(getTableColumns(table)));
        await db.execute(sql`SELECT ${sql.join(columns, sql`, `)} FROM ${sql.join(tables, sql`, `)} LIMIT 0`);
        return READY;
      } catch {
        return FAILED;
      }
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<ReadyResult>(resolve => {
      timer = setTimeout(() => resolve(FAILED), timeoutMs);
    });
    const result = Promise.race([probe, deadline]).then(value => {
      if (timer !== undefined) clearTimeout(timer);
      cache = { result: value, expiresAt: now() + cacheMs };
      return value;
    });
    active = result;
    // Wait for bounded response AND actual DB work before permitting another query. No race can
    // clear the slot before the current response/cache has been established.
    void Promise.all([probe, result]).then(() => {
      if (active === result) active = undefined;
    });
    return result;
  };
}
