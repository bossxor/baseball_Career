import type { createDbFromUrl } from '@playball/db';

type Pool = ReturnType<typeof createDbFromUrl>['pool'];

type LifecycleOptions = {
  /** Trusted local sink; receives a fixed-cardinality summary, never an error object. */
  emit?: (summary: { event: 'db.idle_connection_error' | 'db.pool_close_failed'; count: number }) => void;
  windowMs?: number;
};

/** pg emits 'error' for failed idle clients after removing the unusable connection;
 * without a listener EventEmitter throws, potentially taking down the process.
 * Keep the handler attached through shutdown and never print the provider exception.
 */
export function monitorPool(pool: Pick<Pool, 'on' | 'end'>, options: LifecycleOptions = {}): () => Promise<void> {
  const windowMs = options.windowMs ?? 60_000;
  if (!Number.isSafeInteger(windowMs) || windowMs < 10_000 || windowMs > 3_600_000) throw new RangeError('Invalid pool error window');
  const emit = options.emit ?? (summary => console.warn(JSON.stringify(summary)));
  const safeEmit = (event: 'db.idle_connection_error' | 'db.pool_close_failed', count: number) => {
    try { void Promise.resolve(emit({ event, count })).catch(() => undefined); } catch { /* sink unavailable */ }
  };
  let count = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  pool.on('error', () => {
    count = Math.min(count + 1, 1_000_000);
    if (timer === undefined) {
      timer = setTimeout(() => {
        const n = count;
        count = 0;
        timer = undefined;
        safeEmit('db.idle_connection_error', n);
      }, windowMs);
      timer.unref?.();
    }
  });

  let closing: Promise<void> | undefined;
  return () => {
    if (!closing) {
      closing = (async () => {
        try { await pool.end(); }
        catch { safeEmit('db.pool_close_failed', 1); }
        finally {
          if (timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
            if (count) safeEmit('db.idle_connection_error', count);
            count = 0;
          }
        }
      })();
    }
    return closing;
  };
}
