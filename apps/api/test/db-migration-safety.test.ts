import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { databaseConnectionPlan, requireSchemaMigration } from '@playball/db';

const direct = 'postgresql://test-migration:synthetic-password@db.example.invalid/playball?sslmode=require';
const target = 'db.example.invalid:5432/playball';

test('schema migration requires explicit opt-in, direct URL, exact target and dedicated role', () => {
  assert.throws(() => requireSchemaMigration({DATABASE_URL_DIRECT:direct}),/PLAYBALL_SCHEMA_APPLY=1/);
  assert.throws(() => requireSchemaMigration({PLAYBALL_SCHEMA_APPLY:'1',DATABASE_URL:direct,PLAYBALL_SCHEMA_TARGET:target}),/DATABASE_URL_DIRECT/);
  assert.throws(() => requireSchemaMigration({PLAYBALL_SCHEMA_APPLY:'1',DATABASE_URL_DIRECT:direct}),/PLAYBALL_SCHEMA_TARGET/);
  assert.throws(() => requireSchemaMigration({PLAYBALL_SCHEMA_APPLY:'1',DATABASE_URL_DIRECT:direct,PLAYBALL_SCHEMA_TARGET:'other.invalid:5432/playball'}),/does not match/);
  assert.throws(() => requireSchemaMigration({PLAYBALL_SCHEMA_APPLY:'1',DATABASE_URL_DIRECT:direct,DATABASE_URL:direct,PLAYBALL_SCHEMA_TARGET:target}),/separate migration/);
  const pooled = direct.replace('db.example.invalid','db-pooler.example.invalid');
  assert.throws(() => requireSchemaMigration({PLAYBALL_SCHEMA_APPLY:'1',DATABASE_URL_DIRECT:pooled,PLAYBALL_SCHEMA_TARGET:'db-pooler.example.invalid:5432/playball'}),/non-pooled/);
  assert.throws(() => requireSchemaMigration({PLAYBALL_SCHEMA_APPLY:'1',DATABASE_URL_DIRECT:'postgres://db.example.invalid/playball',PLAYBALL_SCHEMA_TARGET:target}),/explicit migration role/);
  const plan = requireSchemaMigration({PLAYBALL_SCHEMA_APPLY:'1',DATABASE_URL_DIRECT:direct,PLAYBALL_SCHEMA_TARGET:target});
  assert.equal(plan.target,target);
  assert.equal(plan.database,'playball');
  assert.equal(plan.username,'test-migration');
  assert.equal(new URL(plan.drizzleUrl).searchParams.get('sslmode'),'verify-full');
});

test('migration pool enforces effective certificate verification in node-postgres', () => {
  for(const url of [direct, direct.replace('?sslmode=require',''), direct.replace('sslmode=require','sslmode=verify-full')]){
    const plan=databaseConnectionPlan(url,{});
    assert.deepEqual(plan.pool.ssl,{rejectUnauthorized:true});
    assert.equal(new URL(plan.pool.connectionString!).searchParams.get('sslmode'),null);
    // Creating a client only parses the configuration; it does not connect.
    const client = new pg.Client(plan.pool);
    const effective = (client as unknown as {connectionParameters:{ssl: unknown}}).connectionParameters.ssl;
    assert.deepEqual(effective,{rejectUnauthorized:true});
  }
  const local=databaseConnectionPlan('postgres://test@127.0.0.1/playball?sslmode=disable',{});
  assert.equal(local.pool.ssl,false);
  assert.equal(databaseConnectionPlan('postgres://test@localhost/playball',{}).pool.ssl,false);
  assert.deepEqual(databaseConnectionPlan('postgres://test@localhost/playball?sslmode=require',{}).pool.ssl,{rejectUnauthorized:true});
  assert.throws(()=>databaseConnectionPlan('postgres://test@localhost/playball?sslmode=disable',{NODE_ENV:'production'}),/Plaintext/);
  assert.deepEqual(databaseConnectionPlan('postgres://test@localhost/playball',{NODE_ENV:'production'}).pool.ssl,{rejectUnauthorized:true});
});

test('unsafe TLS and target overrides fail before constructing a driver or exposing credentials',()=>{
  for(const unsafe of [
    'sslmode=disable','sslmode=prefer','sslmode=verify-ca','sslmode=no-verify',
    'ssl=no-verify','ssl=0','sslmode=require&uselibpqcompat=true',
    'sslmode=verify-full&sslmode=disable','sslmode=verify-full&sslnegotiation=direct',
    'sslmode=verify-full&sslrootcert=%2Fetc%2Fsecret',
    'sslmode=verify-full&host=other.example.invalid','sslmode=verify-full&port=1234',
  ]){
    const url = direct.replace('sslmode=require',unsafe);
    assert.throws(()=>databaseConnectionPlan(url,{}),err=>{
      assert.ok(err instanceof Error);
      assert.ok(!err.message.includes('synthetic-password'));
      return true;
    });
  }
  assert.throws(()=>databaseConnectionPlan(direct,{NODE_TLS_REJECT_UNAUTHORIZED:'0'}),/must not be disabled/);
  assert.throws(()=>databaseConnectionPlan('not a URL: synthetic-password',{}),err=>{
    assert.ok(err instanceof Error);
    assert.ok(!err.message.includes('synthetic-password'));
    return true;
  });
});

test('schema CLI ignores runtime and .env credentials and refuses mismatched targets before connection', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'playball-schema-guard-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../../../scripts/m3-apply-schema.mjs', import.meta.url));
  writeFileSync(join(cwd,'.env'), `DATABASE_URL_DIRECT=${direct}\nPLAYBALL_SCHEMA_APPLY=1\nPLAYBALL_SCHEMA_TARGET=${target}\n`);
  // All supplied configuration is synthetic. Never supply a valid target to this CLI test.
  const cases: { args: string[]; env: NodeJS.ProcessEnv; message: RegExp }[] = [
    {args:['--apply'],env:{DATABASE_URL:direct},message:/PLAYBALL_SCHEMA_APPLY=1/},
    {args:['--apply'],env:{PLAYBALL_SCHEMA_APPLY:'1',PLAYBALL_SCHEMA_TARGET:target,DATABASE_URL:direct},message:/requires dedicated DATABASE_URL_DIRECT/},
    {args:['--apply'],env:{PLAYBALL_SCHEMA_APPLY:'1',PLAYBALL_SCHEMA_TARGET:'different.example.invalid:5432/playball',DATABASE_URL_DIRECT:direct},message:/does not match/},
    {args:[],env:{PLAYBALL_SCHEMA_APPLY:'1',PLAYBALL_SCHEMA_TARGET:target,DATABASE_URL_DIRECT:direct},message:/requires --apply/},
  ];
  for(const row of cases){
    const result=spawnSync(process.execPath,[script,...row.args],{cwd,env:{NODE_ENV:'test',...row.env},encoding:'utf8',timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status,1);
    assert.match(result.stderr,row.message);
    assert.ok(!result.stderr.includes('synthetic-password'));
  }
});
