import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { and, eq } from 'drizzle-orm';
import { commandReceipts, createTestDb, gameSaves, privateFiles, seedAllowedSubject, seedSave } from '@playball/db';
import { createApp } from '../src/app.js';
import { json } from './json.js';

const owner = 'security-second-owner';
const other = 'security-second-other';
const headers = (subject = owner) => ({ Authorization: `Bearer dev:${subject}`, 'Content-Type': 'application/json' });
const post = (app: ReturnType<typeof createApp>, path: string, data: unknown, subject = owner) =>
  app.request(path, { method: 'POST', headers: headers(subject), body: JSON.stringify(data) });
const get = (app: ReturnType<typeof createApp>, path: string, subject = owner) => app.request(path, {headers: headers(subject)});
const careerSeed = { name: '보안확인', kind: 'HITTER', position: 'CF', throws: 'R', bats: 'L', pitchForm: null, archetype: 'BALANCED', focus: ['CONTACT', 'POWER', 'DISCIPLINE', 'RUNNING'] };
const clubSeed = { worldKey: 'kbo-club', seed: 'second-review', difficulty: 'REALISTIC', clubId: 'LG' };
const demo = { total: 3, weights: [1], capacities: [10] };

async function fresh() {
  const {db, client} = await createTestDb();
  await seedAllowedSubject(db, owner);
  await seedAllowedSubject(db, other);
  return {db, client, app: createApp({db, auth: {allowDevBearer: true}})};
}

test('persisted save mode isolates commands and resolves overlapping career/club screen IDs', async t => {
  const {db, client, app} = await fresh();
  t.after(() => client.close());
  const career = await post(app, '/api/game-creations', {creationId: 'career-second', mode: 'CAREER'});
  const club = await post(app, '/api/game-creations', {creationId: 'club-second', mode: 'CLUB'});
  assert.equal(career.status, 200);
  assert.equal(club.status, 200);
  const {saveId: careerId} = await json<{saveId:string}>(career);
  const {saveId: clubId} = await json<{saveId:string}>(club);
  const command = (id: string, commandId:string, expectedRevision:number, type:string, payload:unknown) => post(app, `/api/saves/${id}/commands`, {commandId,expectedRevision,type,payload});
  assert.equal((await command(careerId,'ui-seed',0,'UI_SEED',careerSeed)).status,200);
  assert.equal((await command(clubId,'club-seed',0,'CLUB_CREATE',clubSeed)).status,200);
  const before = await db.select().from(gameSaves);
  assert.equal((await command(careerId,'wrong-club',1,'CLUB_CREATE',clubSeed)).status,400);
  assert.equal((await command(clubId,'wrong-career',1,'UI_SEED',careerSeed)).status,400);
  assert.equal((await command(clubId,'wrong-demo',1,'ALLOCATE_DEMO',demo)).status,400);
  const after = await db.select().from(gameSaves);
  assert.deepEqual(after,before,'wrong-mode requests must not change state/summary/revision');
  assert.equal((await db.select().from(commandReceipts)).length,2,'wrong-mode requests receive no applied receipt');

  const careerS13 = await get(app,`/api/saves/${careerId}/screens/S13`);
  assert.equal(careerS13.status,200);
  const careerView = await json<{screenId:string;options:unknown[];revision:string}>(careerS13);
  assert.equal(careerView.screenId,'S13');
  assert.ok(Array.isArray(careerView.options));
  assert.equal(careerView.revision,'1');
  const clubS13 = await get(app,`/api/saves/${clubId}/screens/S13`);
  assert.equal(clubS13.status,200);
  assert.ok(Array.isArray((await json<{lines:unknown[]}>(clubS13)).lines));
  assert.equal((await get(app,`/api/saves/${clubId}/career`)).status,400);
  assert.equal((await get(app,`/api/saves/${clubId}/screens/S04`)).status,400);
  assert.equal((await get(app,`/api/saves/${careerId}/screens/S13`,other)).status,404);
  assert.equal((await get(app,`/api/saves/${clubId}/screens/S13`,other)).status,404);
});

test('restore display names reject DB-incompatible text and preserve complete emoji at the length boundary', async t => {
  const {db,client,app} = await fresh();
  t.after(() => client.close());
  await seedSave(db,{id:'restore-source',ownerId:owner});
  const backup = await post(app,'/api/saves/restore-source/backups',{requestId:'source-backup'});
  assert.equal(backup.status,201);
  const {fileId,contentHash}=await json<{fileId:string;contentHash:string}>(backup);
  const restore = (restoreRequestId:string,displayName:string) => post(app,'/api/restores',{restoreRequestId,backupId:fileId,backupHash:contentHash,displayName});
  for (const [i,bad] of ['name\0bad','\ud800'].entries()) {
    const result = await restore(`invalid-${i}`,bad);
    assert.equal(result.status,400);
    assert.equal((await json<{code:string}>(result)).code,'INVALID_REQUEST');
  }
  const name = 'a'.repeat(199)+'😀'+'ignored';
  const result = await restore('valid',name);
  assert.equal(result.status,201);
  const {targetSaveId}=await json<{targetSaveId:string}>(result);
  const [restored]=await db.select().from(gameSaves).where(eq(gameSaves.id,targetSaveId));
  assert.equal((restored?.summary as {displayName:string}).displayName,'a'.repeat(199)+'😀');
});

test('revision values obey PostgreSQL bigint bounds, and overflowed JSON exponent never hashes as null', async t => {
  const {db,client,app}=await fresh();
  t.after(() => client.close());
  await seedSave(db,{id:'numeric-source',ownerId:owner});
  await seedSave(db,{id:'max-revision',ownerId:owner,revision:9223372036854775807n});
  const path='/api/saves/numeric-source/commands';
  const base={commandId:'numeric',expectedRevision:0,type:'ALLOCATE_DEMO',payload:{...demo,extra:null}};
  assert.equal((await post(app,path,base)).status,200);
  const raw=JSON.stringify(base).replace('"extra":null','"extra":1e1000');
  const overflow=await app.request(path,{method:'POST',headers:headers(),body:raw});
  assert.equal(overflow.status,400,'must reject instead of replaying the null receipt');
  for(const rev of ['9'.repeat(100),'9223372036854775808','-1']) {
    assert.equal((await post(app,path,{...base,commandId:'bad-revision',expectedRevision:rev})).status,400);
  }
  const exhausted=await post(app,'/api/saves/max-revision/commands',{...base,expectedRevision:'9223372036854775807'});
  assert.equal(exhausted.status,409);
  assert.equal((await json<{code:string}>(exhausted)).code,'REVISION_LIMIT_REACHED');
  const [stored]=await db.select().from(gameSaves).where(eq(gameSaves.id,'max-revision'));
  assert.equal(stored?.revision,9223372036854775807n);
});

test('persistent per-owner rolling backup quota is atomic, replay-safe and non-destructive across app instances', async t => {
  const {db,client,app}=await fresh();
  t.after(() => client.close());
  await seedSave(db,{id:'quota-source',ownerId:owner});
  await seedSave(db,{id:'other-source',ownerId:other});
  const body=JSON.stringify({schemaVersion:1,kind:'BACKUP',saveId:'quota-source',revision:'0',phase:'BOOT',summary:{},state:{}});
  const contentHash=createHash('sha256').update(body).digest('hex');
  const now=Date.now();
  for(let i=0;i<10;i++){
    const id=`prior-${i}`;
    await db.insert(privateFiles).values({id,ownerId:owner,saveId:'quota-source',kind:'BACKUP',status:'READY',
      mime:'application/json; charset=utf-8',byteSize:Buffer.byteLength(body),contentHash,body,fileName:'backup.json',requestId:id,
      createdAt:new Date(i===0?now-2*60*60*1000:now-10*60*1000)});
  }
  const anotherApp=createApp({db,auth:{allowDevBearer:true}});
  const route='/api/saves/quota-source/backups';
  const ids=['quota-race-a','quota-race-b'];
  const results=await Promise.all([post(app,route,{requestId:ids[0]}),post(anotherApp,route,{requestId:ids[1]})]);
  assert.deepEqual(results.map(res=>res.status).sort(),[201,429]);
  const rejected=results.find(res=>res.status===429)!;
  const retryAfter=Number(rejected.headers.get('Retry-After'));
  assert.ok(Number.isInteger(retryAfter)&&retryAfter>0&&retryAfter<=3600);
  assert.equal((await json<{code:string}>(rejected)).code,'BACKUP_RATE_LIMITED');
  const acceptedIndex=results.findIndex(res=>res.status===201);
  const accepted=await json<{fileId:string}>(results[acceptedIndex]!);
  const replay=await post(anotherApp,route,{requestId:ids[acceptedIndex]});
  assert.equal(replay.status,200);
  assert.equal((await json<{fileId:string}>(replay)).fileId,accepted.fileId);
  assert.equal((await post(anotherApp,route,{requestId:'quota-new'})).status,429);
  assert.equal((await post(anotherApp,'/api/saves/other-source/backups',{requestId:'other'},other)).status,201);
  const own=await db.select().from(privateFiles).where(and(eq(privateFiles.ownerId,owner),eq(privateFiles.kind,'BACKUP')));
  assert.equal(own.length,11,'ten within last hour plus prior old backup retained');
  assert.ok(own.some(row=>row.id==='prior-0'));
});
