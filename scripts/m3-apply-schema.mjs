import pg from 'pg';
import { M3_CORE_SQL, requireSchemaMigration } from '@playball/db';

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || args[0] !== '--apply') {
    console.error('Schema apply requires --apply, PLAYBALL_SCHEMA_APPLY=1 and an explicitly confirmed target');
    process.exitCode = 1;
    return;
  }

  let migration;
  try {
    migration = requireSchemaMigration();
  } catch (error) {
    // Guard errors contain no connection URLs or credentials.
    console.error(error instanceof Error ? error.message : 'Schema apply configuration invalid');
    process.exitCode = 1;
    return;
  }

  const pool = new pg.Pool(migration.pool);
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Confirm the actual session before any DDL; do not print the actual or expected role.
      const identity = await client.query('SELECT current_database() AS database, current_user AS username');
      if (identity.rows[0]?.database !== migration.database || identity.rows[0]?.username !== migration.username) {
        throw new Error('Unexpected migration database or role');
      }
      await client.query('SET LOCAL search_path TO public');
      await client.query(M3_CORE_SQL);
      const r = await client.query(
        `SELECT tablename FROM pg_tables
         WHERE schemaname='public'
           AND tablename IN ('profiles','game_saves','command_receipts','auth_allowed_subjects','private_files')
         ORDER BY 1`,
      );
      if (r.rows.length !== 5) throw new Error('Schema verification did not find all expected tables');
      await client.query('COMMIT');
      console.log(r.rows.map(x => x.tablename).join(','));
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Schema apply failed; verify target state before retrying');
      process.exitCode = 1;
    } finally {
      client.release();
    }
  } catch {
    // Driver messages can include connection details; never print them.
    console.error('Schema connection failed; verify configured target and TLS');
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {
      console.error('Schema connection cleanup failed; verify target status');
      process.exitCode = 1;
    });
  }
}

await main();
