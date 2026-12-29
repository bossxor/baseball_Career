import assert from 'node:assert/strict';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { createTestDb, gameSaves, seedAllowedSubject } from '@playball/db';
import { createApp } from '../src/app.js';
import { json } from './json.js';

const owner='summary-owner';
const stranger='summary-other';
const headers=(subject=owner)=>({Authorization:`Bearer dev:${subject}`,'Content-Type':'application/json'});
type App=ReturnType<typeof createApp>;
type Summary={id:string; revision:string; summary:Record<string,unknown>};
const post=(app:App,path:string,data:unknown,subject=owner)=>app.request(path,{method:'POST',headers:headers(subject),body:JSON.stringify(data)});
const get=(app:App,path:string,subject=owner)=>app.request(path,{headers:headers(subject)});
const create=async(app:App,id:string,mode:'CAREER'|'CLUB')=>{
  const res=await post(app,'/api/game-creations',{creationId:id,mode});
  assert.equal(res.status,200);
  return (await json<{saveId:string}>(res)).saveId;
};
const command=(app:App,id:string,commandId:string,expectedRevision:number,type:string,payload:unknown)=>post(app,`/api/saves/${id}/commands`,{commandId,expectedRevision,type,payload});
const summary=async(app:App,id:string)=>{
  const res=await get(app,`/api/saves/${id}`);
  assert.equal(res.status,200);
  const result=await json<Summary>(res);
  assert.equal('state' in result,false);
  return result;
};
const backup=async(app:App,saveId:string,requestId:string)=>{
  const res=await post(app,`/api/saves/${saveId}/backups`,{requestId});
  assert.equal(res.status,201);
  return json<{fileId:string;contentHash:string}>(res);
};
const restore=async(app:App,file:{fileId:string;contentHash:string},restoreRequestId:string,displayName?:string)=>{
  const res=await post(app,'/api/restores',{restoreRequestId,backupId:file.fileId,backupHash:file.contentHash,...(displayName===undefined?{}:{displayName})});
  assert.equal(res.status,201);
  return (await json<{targetSaveId:string}>(res)).targetSaveId;
};
const seed={name:'테스트선수',kind:'HITTER',position:'CF',throws:'R',bats:'L',pitchForm:null,archetype:'BALANCED',focus:['CONTACT','POWER','DISCIPLINE','RUNNING']};
const clubSeed={worldKey:'kbo-club',seed:'summary-club',difficulty:'REALISTIC',clubId:'LG'};

async function fresh(){
  const {db,client}=await createTestDb();
  await seedAllowedSubject(db,owner);
  await seedAllowedSubject(db,stranger);
  return {db,client,app:createApp({db,auth:{allowDevBearer:true}})};
}

test('career title and restored display name survive genuine progress and choice while command receipt stays a delta',async t=>{
  const {app,client}=await fresh();
  t.after(()=>client.close());
  const source=await create(app,'career-summary','CAREER');
  assert.equal((await command(app,source,'seed',0,'UI_SEED',seed)).status,200);
  const adv=await command(app,source,'advance',1,'UI_ADVANCE',{mode:'ONE_GAME',displayName:'not-trusted'});
  assert.equal(adv.status,200);
  const receipt=await json<{summary:Record<string,unknown>}>(adv);
  assert.deepEqual(receipt.summary,{type:'UI_ADVANCE',day:1,phase:'season'});
  assert.equal((await command(app,source,'choose',2,'UI_CHOOSE',{screenId:'S22',optionId:'keep'})).status,200);
  const original=await summary(app,source);
  assert.equal(original.summary.name,seed.name);
  assert.equal(original.summary.creationId,'career-summary');
  assert.equal(original.summary.displayName,undefined);
  assert.equal(original.summary.type,'UI_CHOOSE');
  assert.equal(original.summary.day,undefined,'stale prior command fields are not retained');

  const file=await backup(app,source,'career-backup');
  const copy=await restore(app,file,'career-copy','사용자 표시 이름');
  const restored=await summary(app,copy);
  assert.equal(restored.summary.name,seed.name);
  assert.equal(restored.summary.displayName,'사용자 표시 이름');
  assert.equal(restored.summary.restoredFrom,file.fileId);
  assert.equal(restored.revision,'3');
  const mutationPayload={mode:'ONE_GAME',displayName:'forged new title'};
  const progressed=await command(app,copy,'advance-copy',3,'UI_ADVANCE',mutationPayload);
  assert.equal(progressed.status,200);
  const progressedReceipt=await json<{summary:Record<string,unknown>}>(progressed);
  assert.deepEqual(progressedReceipt.summary,{type:'UI_ADVANCE',day:2,phase:'season'});
  const replay=await command(app,copy,'advance-copy',3,'UI_ADVANCE',mutationPayload);
  assert.equal(replay.status,200);
  assert.deepEqual(await json(replay),progressedReceipt,'receipt replay still returns exact command delta');
  const persistedReceipt=await get(app,`/api/saves/${copy}/commands/advance-copy`);
  assert.equal(persistedReceipt.status,200);
  assert.deepEqual(await json(persistedReceipt),progressedReceipt);
  assert.equal((await command(app,copy,'choose-copy',4,'UI_CHOOSE',{screenId:'S23',optionId:'basic',displayName:'forged'})).status,200);

  const after=await summary(app,copy);
  assert.equal(after.summary.name,seed.name);
  assert.equal(after.summary.displayName,'사용자 표시 이름');
  assert.equal(after.summary.restoredFrom,file.fileId);
  assert.equal(after.summary.creationId,'career-summary');
  assert.equal(after.revision,'5');
  assert.deepEqual(await summary(app,source),original,'source save stays unchanged');

  const secondBackup=await backup(app,copy,'copy-backup');
  const unnamed=await restore(app,secondBackup,'unnamed-copy');
  const unnamedSummary=await summary(app,unnamed);
  assert.equal(unnamedSummary.summary.name,seed.name);
  assert.equal(unnamedSummary.summary.displayName,null,'a new restore without label does not inherit another copy label');
  assert.equal(unnamedSummary.summary.restoredFrom,secondBackup.fileId);
});

test('club identity and custom copy label survive real club commands; legacy summaries recover without exposing state',async t=>{
  const {db,app,client}=await fresh();
  t.after(()=>client.close());
  const career=await create(app,'legacy-career','CAREER');
  assert.equal((await command(app,career,'career-seed',0,'UI_SEED',seed)).status,200);
  assert.equal((await command(app,career,'career-advance',1,'UI_ADVANCE',{mode:'ONE_GAME'})).status,200);

  const club=await create(app,'club-summary','CLUB');
  assert.equal((await command(app,club,'club-seed',0,'CLUB_CREATE',clubSeed)).status,200);
  assert.equal((await command(app,club,'lineup',1,'CLUB_LINEUP',{auto:true})).status,200);
  const originalClub=await summary(app,club);
  assert.equal(originalClub.summary.clubId,'LG');
  assert.equal(typeof originalClub.summary.seasonKey,'string');
  const file=await backup(app,club,'club-backup');
  const copy=await restore(app,file,'club-copy','구단 복사본');
  const start=await command(app,copy,'club-start',2,'CLUB_START',{displayName:'forged title'});
  assert.equal(start.status,200);
  const startReceipt=await json<{summary:Record<string,unknown>}>(start);
  assert.equal(startReceipt.summary.displayName,undefined);
  const copySummary=await summary(app,copy);
  assert.equal(copySummary.summary.clubId,'LG');
  assert.equal(copySummary.summary.seasonKey,originalClub.summary.seasonKey);
  assert.equal(copySummary.summary.displayName,'구단 복사본');
  assert.equal(copySummary.summary.restoredFrom,file.fileId);

  // Simulate pre-fix rows whose command summaries had lost their display identity.
  const legacyCareer={type:'UI_ADVANCE',day:1,phase:'season'};
  const legacyClub={type:'ALLOCATE_DEMO',gains:[1]};
  await db.update(gameSaves).set({summary:legacyCareer}).where(eq(gameSaves.id,career));
  await db.update(gameSaves).set({summary:legacyClub}).where(eq(gameSaves.id,club));
  const gotCareer=await summary(app,career);
  const gotClub=await summary(app,club);
  assert.equal(gotCareer.summary.name,seed.name);
  assert.equal(gotClub.summary.clubId,'LG');
  assert.equal(gotClub.summary.seasonKey,originalClub.summary.seasonKey);
  const listed=await get(app,'/api/saves');
  assert.equal(listed.status,200);
  const raw=await listed.text();
  assert.ok(Buffer.byteLength(raw)<8192,'list transfers summaries, not the large club world');
  const rows=JSON.parse(raw) as {items:Summary[]};
  assert.equal(rows.items.find(x=>x.id===career)?.summary.name,seed.name);
  assert.equal(rows.items.find(x=>x.id===club)?.summary.clubId,'LG');
  assert.equal(rows.items.find(x=>x.id===copy)?.summary.displayName,'구단 복사본');
  assert.ok(rows.items.every(item=>!('state' in item)&&!('fallbackName' in item)&&!('fallbackClubId' in item)));
  assert.equal((await get(app,`/api/saves/${career}`,stranger)).status,404);
  const foreign=await get(app,'/api/saves',stranger);
  assert.deepEqual((await json<{items:unknown[]}>(foreign)).items,[]);

  const [rawCareer]=await db.select({summary:gameSaves.summary}).from(gameSaves).where(eq(gameSaves.id,career));
  const [rawClub]=await db.select({summary:gameSaves.summary}).from(gameSaves).where(eq(gameSaves.id,club));
  assert.deepEqual(rawCareer?.summary,legacyCareer,'read repair does not write historical state');
  assert.deepEqual(rawClub?.summary,legacyClub);
});
