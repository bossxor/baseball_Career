import { serve } from '@hono/node-server';
import { createDbFromUrl } from '@playball/db';
import { createApp } from './app.js';
import { normalizeAuthOptions, serverAuthHostname } from './auth.js';
import { monitorPool } from './pool-lifecycle.js';

const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid PORT');
const auth = normalizeAuthOptions();
const hostname = serverAuthHostname(auth);

const databaseUrl = process.env.DATABASE_URL;
const connection = databaseUrl ? createDbFromUrl(databaseUrl) : undefined;
const closePool = connection ? monitorPool(connection.pool) : undefined;
const app = createApp({ ...(connection ? { db: connection.db } : {}), auth });

const server = serve({ fetch: app.fetch, hostname, port }, info => {
  console.log(`Playball API listening on http://${hostname}:${info.port}`);
});
let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    // Stop accepting HTTP connections and let in-flight work finish first.
    server.close(() => { void closePool?.(); });
  });
}
