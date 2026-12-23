import assert from 'node:assert/strict';
import test from 'node:test';
import { commandReceipts, createTestDb, gameSaves, seedAllowedSubject } from '@playball/db';
import { requestHash } from '../src/canonical-json.js';
import { creationFingerprint } from '../src/native-creation.js';
import { createApp } from '../src/app.js';

test('a command for the other game mode never changes the save, revision, or receipt', async t => {
  const {db,client} = await createTestDb(); t.after(()=>client.close());
  await seedAllowedSubject(db,'modes');
  const app = createApp({db,auth:{allowDevBearer:true}});
  const post = (path:string,body:unknown) => app.request(path,{method:'POST',headers:{Authorization:'Bearer dev:modes','Content-Type':'application/json'},body:JSON.stringify(body)});
  const make = async (mode: string) => (await (await post('/api/game-creations',{creationId:'mode-'+mode,mode})).json() as {saveId:string}).saveId;
  const career = await make('CAREER'), club = await make('CLUB');
  const before = await db.select().from(gameSaves);
  const clubPayload = {worldKey:'mode-test',seed:'local-test',difficulty:'REALISTIC',clubId:'LG'};
  for(const [id,type,payload,code] of [
    [career,'CLUB_CREATE',clubPayload,'CLUB_SAVE_REQUIRED'],
    [club,'CAREER_AMATEUR_PREP_START',{careerRevision:0},'CAREER_SAVE_REQUIRED'],
    [club,'UI_SEED',{},'CAREER_SAVE_REQUIRED'],
  ] as const){
    const result = await post('/api/saves/'+id+'/commands',{commandId:'wrong',expectedRevision:0,type,payload});
    assert.equal(result.status,400); assert.equal((await result.json() as {code:string}).code, code);
  }
  assert.deepEqual(await db.select().from(gameSaves),before);
  assert.equal((await db.select().from(commandReceipts)).length,0);
  assert.equal((await post('/api/saves/'+club+'/commands',{commandId:'wrong',expectedRevision:0,type:'CLUB_CREATE',payload:clubPayload})).status,200);
});

test('shared device/account fingerprint preserves previously committed valid v2 hashes', () => {
  const payload = {name:'첫시즌',pitchForm:null,focus:['CONTACT','RUNNING'],seasonYear:2027};
  assert.equal(creationFingerprint('CAREER',payload),requestHash({type:'CREATE:CAREER:2:1.0.0',payload,expectedRevision:0}));
});
