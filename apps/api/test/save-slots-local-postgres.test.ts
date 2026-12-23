import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createDbFromUrl, M3_CORE_SQL } from '@playball/db';
import { createApp } from '../src/app.js';
import { json } from './json.js';

// Optional stronger lock proof: never read DATABASE_URL or use a remote database.
const url = process.env.PLAYBALL_LOCAL_QA_DATABASE_URL;
test('native PostgreSQL: ten independent pooled requests share only one last slot', {skip:!url}, async t => {
  const target = new URL(url!);
  assert.ok(['postgresql:','postgres:'].includes(target.protocol));
  assert.ok(['127.0.0.1','[::1]'].includes(target.hostname) && /^\/playball_qa_[a-z0-9_]+$/.test(target.pathname)
    && !target.search && !target.hash, 'requires a disposable loopback playball_qa_* database without query overrides');
  const {pool, db} = createDbFromUrl(url!);
  t.after(()=>pool.end());
  await pool.query(M3_CORE_SQL);
  const owner = 'slot-race-'+randomUUID();
  await pool.query('INSERT INTO profiles(id,display_name) VALUES($1,$1)',[owner]);
  await pool.query("INSERT INTO auth_allowed_subjects(subject,status) VALUES($1,'ACTIVE')",[owner]);
  const app = createApp({db, auth:{allowDevBearer:true}});
  const post = (path:string,body:unknown)=>app.request(path,{method:'POST',headers:{Authorization:'Bearer dev:'+owner,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const seed = await post('/api/game-creations',{creationId:'source',mode:'CAREER'}); assert.equal(seed.status,200);
  const {saveId}=await json<{saveId:string}>(seed);
  const backup=await post('/api/saves/'+saveId+'/backups',{requestId:'snap'}); assert.equal(backup.status,201);
  const snap=await json<{fileId:string;contentHash:string}>(backup);
  for(let i=0;i<8;i++) assert.equal((await post('/api/game-creations',{creationId:'pre'+i,mode:'CLUB'})).status,200);
  const burst = await Promise.all(Array.from({length:10},(_,i)=>i%2===0?
    post('/api/restores',{restoreRequestId:'job'+i,backupId:snap.fileId,backupHash:snap.contentHash}):
    post('/api/game-creations',{creationId:'new'+i,mode:'CLUB',creationSchemaVersion:2,rulesVersion:'1.0.0',payload:{clubId:'LG'}})));
  assert.equal(burst.filter(r=>r.ok).length,1);
  assert.equal(burst.filter(r=>r.status===422).length,9);
  assert.ok(pool.totalCount>1, 'must exercise independent database connections');
  const count=await pool.query('SELECT count(*) FROM game_saves WHERE owner_id=$1 AND deleted_at IS NULL',[owner]);
  assert.equal(count.rows[0].count,'10');
  t.diagnostic(`PostgreSQL ${(await pool.query('SHOW server_version')).rows[0].server_version}; pool=${pool.totalCount}; responses=${burst.map(r=>r.status)}; active=10`);
});
