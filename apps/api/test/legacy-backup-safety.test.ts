import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import {
  allowlistStatusEnum, authAllowedSubjects, commandReceipts, createTestDb, gameSaves, privateFileKindEnum,
  privateFileStatusEnum, privateFiles, profiles, saveModeEnum, seedAllowedSubject, seedSave,
} from '@playball/db';
import { createApp } from '../src/app.js';
import { MAX_PRIVATE_FILE_BYTES } from '../src/private-files.js';
import { json } from './json.js';

const owner='legacy-owner';
const other='legacy-other';
const source='legacy-source';
const headers=(subject=owner)=>({Authorization:`Bearer dev:${subject}`,'Content-Type':'application/json'});
const sha=(body:string)=>createHash('sha256').update(body,'utf8').digest('hex');
type App=ReturnType<typeof createApp>;
const get=(app:App,path:string,subject=owner)=>app.request(path,{headers:headers(subject)});
const post=(app:App,path:string,data:unknown,subject=owner)=>app.request(path,{method:'POST',headers:headers(subject),body:JSON.stringify(data)});
const snapshot=(state:Record<string,unknown>)=>JSON.stringify({schemaVersion:1,kind:'BACKUP',saveId:source,mode:'CAREER',revision:'0',phase:'BOOT',state,summary:{}});
function privateFile(id:string,body:string) {
  return {id,ownerId:owner,saveId:source,requestId:id,kind:'BACKUP' as const,status:'READY' as const,
    mime:'application/json; charset=utf-8',byteSize:Buffer.byteLength(body,'utf8'),contentHash:sha(body),body,fileName:`${id}.json`};
}
type Meta={fileId:string;status:string;contentHash:string;byteSize:number;restorePolicy:string};
async function fresh() {
  const {db,client}=await createTestDb();
  await seedAllowedSubject(db,owner);
  await seedAllowedSubject(db,other);
  await seedSave(db,{id:source,ownerId:owner});
  const queries:string[]=[];
  const traced=drizzle(client,{
    schema:{allowlistStatusEnum,authAllowedSubjects,commandReceipts,gameSaves,privateFileKindEnum,privateFileStatusEnum,privateFiles,profiles,saveModeEnum},
    logger:{logQuery(query){queries.push(query);}},
  });
  const app=createApp({db:traced,auth:{allowDevBearer:true}});
  return {db,client,app,queries};
}
function assertNoBody(queries:string[]) {
  assert.ok(queries.every(query=>!/"body"/i.test(query)), 'metadata/legacy policy must not query backup content');
}

test('owner metadata listing keeps valid small and oversized legacy READY rows; oversized content is never queried',async t=>{
  const {db,client,app,queries}=await fresh();
  t.after(()=>client.close());
  const created=await post(app,`/api/saves/${source}/backups`,{requestId:'small'});
  assert.equal(created.status,201);
  const small=await json<Meta>(created);
  assert.equal(small.restorePolicy,'INLINE_V1');
  const largeBody=snapshot({padding:'x'.repeat(MAX_PRIVATE_FILE_BYTES)});
  const legacy=privateFile('large-legacy',largeBody);
  assert.ok(legacy.byteSize>MAX_PRIVATE_FILE_BYTES);
  await db.insert(privateFiles).values(legacy);
  const [sourceBefore]=await db.select().from(gameSaves).where(eq(gameSaves.id,source));

  queries.length=0;
  const list=await get(app,`/api/saves/${source}/backups`);
  assert.equal(list.status,200);
  const items=(await json<{items:Meta[]}>(list)).items;
  assert.equal(items.length,2);
  assert.equal(items.find(row=>row.fileId===small.fileId)?.restorePolicy,'INLINE_V1');
  const oversized=items.find(row=>row.fileId===legacy.id)!;
  assert.equal(oversized.status,'READY');
  assert.equal(oversized.restorePolicy,'SERVER_RESTORE_REQUIRED');
  assert.equal(oversized.byteSize,legacy.byteSize);
  assert.equal(oversized.contentHash,legacy.contentHash);
  assert.equal('body' in oversized,false);
  assertNoBody(queries);
  const ownershipSelect=queries.find(query=>/from "game_saves"/i.test(query))!;
  assert.ok(ownershipSelect);
  assert.doesNotMatch(ownershipSelect,/"state"|"summary"/i,'list ownership select must not transfer world state');

  queries.length=0;
  const metaResponse=await get(app,`/api/files/${legacy.id}`);
  assert.equal(metaResponse.status,200);
  assert.equal((await json<Meta>(metaResponse)).restorePolicy,'SERVER_RESTORE_REQUIRED');
  assertNoBody(queries);

  const operations=[
    ()=>get(app,`/api/files/${legacy.id}/content`),
    ()=>post(app,'/api/restores/preview',{backupId:legacy.id}),
    ()=>post(app,'/api/restores',{backupId:legacy.id,backupHash:legacy.contentHash,restoreRequestId:'legacy-restore'}),
  ];
  for(const operation of operations){
    queries.length=0;
    const result=await operation();
    assert.equal(result.status,422);
    const payload=await json<{code:string;byteSize:number;maxInlineBytes:number}>(result);
    assert.equal(payload.code,'BACKUP_REQUIRES_SERVER_RESTORE');
    assert.equal(payload.byteSize,legacy.byteSize);
    assert.equal(payload.maxInlineBytes,MAX_PRIVATE_FILE_BYTES);
    assertNoBody(queries);
  }

  // Existing idempotent request may refer to an old large artifact; never recreate it.
  queries.length=0;
  const replay=await post(app,`/api/saves/${source}/backups`,{requestId:legacy.requestId});
  assert.equal(replay.status,200);
  assert.equal((await json<Meta>(replay)).restorePolicy,'SERVER_RESTORE_REQUIRED');
  assertNoBody(queries);

  const foreign=[
    ()=>get(app,`/api/files/${legacy.id}`,other),
    ()=>get(app,`/api/files/${legacy.id}/content`,other),
    ()=>post(app,'/api/restores/preview',{backupId:legacy.id},other),
    ()=>post(app,'/api/restores',{backupId:legacy.id,backupHash:legacy.contentHash,restoreRequestId:'foreign-legacy'},other),
  ];
  for(const operation of foreign){
    queries.length=0;
    const result=await operation();
    assert.equal(result.status,403);
    const payload=await json<Record<string,unknown>>(result);
    assert.equal(payload.code,'FORBIDDEN');
    assert.equal(payload.byteSize,undefined);
    assert.equal(payload.contentHash,undefined);
    assertNoBody(queries);
    // The metadata select is owner-scoped; the secondary 403 existence check
    // selects only the already-requested id, never foreign private metadata.
    const metadataQueries=queries.filter(query=>/from "private_files"/i.test(query)&&/"byte_size"/i.test(query));
    assert.equal(metadataQueries.length,1);
    assert.match(metadataQueries[0]!,/"owner_id"\s*=/i);
    const secondary=queries.filter(query=>/from "private_files"/i.test(query)&&!/"byte_size"/i.test(query));
    assert.equal(secondary.length,1);
    assert.match(secondary[0]!,/^select "id" from "private_files"/i);
  }
  assert.equal((await get(app,`/api/saves/${source}/backups`,other)).status,404);
  assert.equal((await db.select().from(gameSaves)).length,1,'blocked legacy restore creates no save');

  // A small valid artifact remains usable even when the same list contains a legacy oversized one.
  queries.length=0;
  const dl=await get(app,`/api/files/${small.fileId}/content`);
  assert.equal(dl.status,200);
  assert.equal(sha(await dl.text()),small.contentHash);
  const bodySelect=queries.find(query=>/select "body" from "private_files"/i.test(query));
  assert.ok(bodySelect);
  assert.match(bodySelect,/octet_length\(.+"body"\)\s*=/i);
  assert.match(bodySelect,/octet_length\(.+"body"\)\s*<=/i);
  assert.match(bodySelect,/"owner_id"\s*=/i);
  assert.equal((await post(app,'/api/restores/preview',{backupId:small.fileId})).status,200);
  assert.equal((await post(app,'/api/restores',{backupId:small.fileId,backupHash:small.contentHash,restoreRequestId:'small-restore'})).status,201);
  const [sourceAfter]=await db.select().from(gameSaves).where(eq(gameSaves.id,source));
  assert.deepEqual(sourceAfter,sourceBefore,'source never changed by preview/download/restore');
  const [legacyAfter]=await db.select().from(privateFiles).where(eq(privateFiles.id,legacy.id));
  assert.equal(legacyAfter?.contentHash,legacy.contentHash);
  assert.equal(legacyAfter?.byteSize,legacy.byteSize);
  assert.equal(legacyAfter?.status,'READY');
  assert.equal(legacyAfter?.body,largeBody);
  assert.equal((await db.select().from(privateFiles)).length,2);
});

test('inline body checks reject byte-size lies and hash corruption without misclassifying them as legacy',async t=>{
  const {db,client,app,queries}=await fresh();
  t.after(()=>client.close());
  const body=snapshot({schemaVersion:1});
  const valid=privateFile('size-lie',body);
  await db.insert(privateFiles).values([
    valid,
    {...privateFile('wrong-hash',body),contentHash:'0'.repeat(64)},
    {...privateFile('wrong-size',body),byteSize:1},
  ]);
  // Intentional synthetic DB corruption: a metadata row claiming a small body
  // now points to text over the cap. SQL must reject it before transferring body.
  await db.update(privateFiles).set({body:sql`repeat('x', ${MAX_PRIVATE_FILE_BYTES+1})`})
    .where(eq(privateFiles.id,valid.id));
  for(const id of [valid.id,'wrong-hash','wrong-size']){
    const details=await get(app,`/api/files/${id}`);
    assert.equal(details.status,200);
    assert.equal((await json<Meta>(details)).restorePolicy,'INLINE_V1');
    queries.length=0;
    const res=await get(app,`/api/files/${id}/content`);
    assert.equal(res.status,400);
    assert.equal((await json<{code:string}>(res)).code,'BACKUP_INTEGRITY_ERROR');
    const bounded=queries.find(query=>/select "body" from "private_files"/i.test(query));
    assert.ok(bounded);
    assert.match(bounded,/octet_length\(.+"body"\)\s*=/i);
    assert.match(bounded,/octet_length\(.+"body"\)\s*<=/i);
    assert.equal((await post(app,'/api/restores/preview',{backupId:id})).status,400);
  }
  assert.equal((await db.select({id:gameSaves.id}).from(gameSaves)).length,1);
});
