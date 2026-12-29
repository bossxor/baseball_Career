import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { gameSaves } from '@playball/db';

test('Drizzle offline generation preserves bigint SQL DEFAULT 0 and emits no migration on an unchanged snapshot', t => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const scratch = mkdtempSync(join(tmpdir(), 'playball-drizzle-default-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const schema = join(root, 'packages/db/src/schema.ts');
  const out = join(scratch, 'generated');
  const config = join(scratch, 'drizzle.config.ts');
  // Intentionally use a fresh, credential-free config: never access a database
  // or the repository's historical migration output.
  writeFileSync(config, `export default { dialect: 'postgresql', schema: ${JSON.stringify(schema)}, out: './generated' };\n`);
  const req = createRequire(join(root, 'packages/db/package.json'));
  const cli = join(dirname(req.resolve('drizzle-kit')), 'bin.cjs');
  const env = {
    PATH: process.env.PATH, Path: process.env.Path,
    HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE,
    SystemRoot: process.env.SystemRoot, windir: process.env.windir,
    TMPDIR: scratch, TEMP: scratch, TMP: scratch, NODE_ENV: 'test',
  };

  const generate = (name: string) => {
    const child = spawnSync(process.execPath, [cli, 'generate', '--config', config, '--name', name], {
      cwd: scratch, env, encoding: 'utf8', timeout: 30_000,
    });
    assert.ifError(child.error);
    const log = child.stdout + child.stderr;
    // Kit 0.31.11 may emit an error/stack while still exiting 0.
    assert.equal(child.status, 0, log);
    assert.doesNotMatch(log, /(?:TypeError|ReferenceError|RangeError|Error):|Do not know how to serialize a BigInt/, log);
    return log;
  };

  generate('zero_default');
  const migrations = readdirSync(out).filter(name => name.endsWith('.sql'));
  assert.equal(migrations.length, 1, 'generation must emit an actual SQL file');
  const generated = readFileSync(join(out, migrations[0]!), 'utf8');
  const historical = readFileSync(join(root, 'packages/db/drizzle/0000_m3_core.sql'), 'utf8');
  const bootstrap = readFileSync(join(root, 'packages/db/src/migrate-sql.ts'), 'utf8');
  assert.match(generated, /"revision"\s+bigint\s+DEFAULT\s+0\s+NOT NULL/);
  assert.match(generated, /"resulting_revision"\s+bigint\s+NOT NULL/);
  assert.match(historical, /"revision"\s+bigint\s+DEFAULT\s+0\s+NOT NULL/);
  assert.match(bootstrap, /revision\s+bigint\s+NOT NULL\s+DEFAULT\s+0\s+CHECK/);
  assert.match(generate('unchanged'), /No schema changes, nothing to migrate/i);
  assert.deepEqual(readdirSync(out).filter(name => name.endsWith('.sql')), migrations);
});

test('runtime insert compilation still omits the default revision and binds explicit bigint as before', () => {
  // Mock query compilation only: no driver connection, DDL or data writes.
  const db = drizzle.mock();
  const base = { id: 'synthetic-id', ownerId: 'synthetic-owner', mode: 'CAREER' as const };
  const omitted = db.insert(gameSaves).values(base).toSQL();
  const explicit = db.insert(gameSaves).values({ ...base, revision: 9n }).toSQL();
  assert.match(omitted.sql, /values \(\$1, \$2, \$3, default,/i);
  assert.deepEqual(omitted.params, [base.id, base.ownerId, base.mode]);
  assert.match(explicit.sql, /values \(\$1, \$2, \$3, \$4,/i);
  assert.deepEqual(explicit.params, [base.id, base.ownerId, base.mode, 9n]);
});
