import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { rootCertificates } from 'node:tls';
import pg from 'pg';
import { createPool, verifiedRuntimeConnectionString } from '@playball/db';

const remote='postgresql://runtime:synthetic-password@db.example.invalid/playball';

function sslOf(url:string) {
  // Only construction and configuration parsing: no connect() or query().
  const client=new pg.Client({connectionString:url});
  return (client as unknown as {connectionParameters:{ssl:unknown}}).connectionParameters.ssl;
}

test('runtime enforces explicit strict TLS for remote and production TCP endpoints',()=>{
  for(const suffix of ['', '?sslmode=disable','?sslmode=no-verify','?sslmode=prefer','?sslmode=verify-ca','?ssl=0','?ssl=no-verify']){
    assert.throws(()=>verifiedRuntimeConnectionString(remote+suffix,{}),err=>{
      assert.ok(err instanceof Error);
      assert.ok(!err.message.includes('synthetic-password'));
      return true;
    });
  }
  assert.throws(()=>createPool(remote+'?sslmode=no-verify'),/Unsafe PostgreSQL runtime sslmode/);
  const strict=verifiedRuntimeConnectionString(remote+'?sslmode=verify-full',{});
  assert.equal(new URL(strict).searchParams.get('sslmode'),'verify-full');
  assert.ok(sslOf(strict));
  const legacy=verifiedRuntimeConnectionString(remote+'?sslmode=require&uselibpqcompat=true',{});
  assert.equal(new URL(legacy).searchParams.get('sslmode'),'verify-full');
  const legacySsl=sslOf(legacy) as {rejectUnauthorized?:boolean;checkServerIdentity?:unknown};
  assert.notEqual(legacySsl.rejectUnauthorized,false);
  assert.equal(legacySsl.checkServerIdentity,undefined);
  const fromEnv=verifiedRuntimeConnectionString(remote,{PGSSLMODE:'verify-full'});
  assert.equal(new URL(fromEnv).searchParams.get('sslmode'),'verify-full');
  assert.throws(()=>verifiedRuntimeConnectionString(remote+'?sslmode=verify-full',{NODE_TLS_REJECT_UNAUTHORIZED:'0'}),/must not be disabled/);
  assert.throws(()=>verifiedRuntimeConnectionString('postgres://localhost/playball?sslmode=disable',{NODE_ENV:'production'}),/Plaintext/);
  assert.throws(()=>verifiedRuntimeConnectionString('postgres://localhost/playball',{NODE_ENV:'production'}),/requires sslmode=verify-full/);
});

test('runtime preserves explicit trusted CA and loopback local development, checks effective host override', t=>{
  const local='postgresql://test@127.0.0.1/playball';
  assert.equal(verifiedRuntimeConnectionString(local,{}),local);
  assert.equal(verifiedRuntimeConnectionString(local+'?sslmode=disable',{}),local+'?sslmode=disable');
  assert.equal(verifiedRuntimeConnectionString(local+'?ssl=false',{}),local+'?sslmode=disable');
  assert.throws(()=>verifiedRuntimeConnectionString(local,{PGSSLMODE:'no-verify'}),/Unsafe PostgreSQL runtime PGSSLMODE/);
  assert.equal(verifiedRuntimeConnectionString('/var/run/postgresql playball',{}),'/var/run/postgresql playball');
  assert.equal(verifiedRuntimeConnectionString('postgresql:///playball?host=%2Fvar%2Frun%2Fpostgresql',{}),'postgresql:///playball?host=%2Fvar%2Frun%2Fpostgresql');
  assert.throws(()=>verifiedRuntimeConnectionString(local+'?host=db.example.invalid',{}),/requires sslmode=verify-full/);
  assert.throws(()=>verifiedRuntimeConnectionString(local+'?host=localhost&host=db.example.invalid',{}),/Invalid PostgreSQL runtime URL/);

  const cwd=mkdtempSync(join(tmpdir(),'playball-runtime-ca-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const path=join(cwd,'root.pem');
  const ca=rootCertificates[0]!;
  writeFileSync(path,ca);
  const custom=new URL(remote+'?sslmode=require');
  custom.searchParams.set('sslrootcert',path);
  const result=verifiedRuntimeConnectionString(custom.href,{});
  assert.equal(new URL(result).searchParams.get('sslrootcert'),path);
  assert.equal(new URL(result).searchParams.get('sslmode'),'verify-full');
  const ssl=sslOf(result) as {ca:string;rejectUnauthorized?:boolean;checkServerIdentity?:unknown};
  assert.equal(ssl.ca,ca);
  assert.notEqual(ssl.rejectUnauthorized,false);
  assert.equal(ssl.checkServerIdentity,undefined);
});
