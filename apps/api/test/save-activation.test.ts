import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { commandReceipts, createTestDb, gameSaves, seedAllowedSubject, M3_CORE_SQL } from '@playball/db';
import { createApp } from '../src/app.js';
import { readOwnedSave } from '../src/save-state.js';
import { json } from './json.js';

const owner = 'atomic-player';
const headers = (who = owner) => ({ Authorization: 'Bearer dev:' + who, 'Content-Type': 'application/json' });
const school = { name: '첫시즌', kind: 'HITTER', position: 'CF', throws: 'R', bats: 'L', pitchForm: null,
  archetype: 'BALANCED', focus: ['CONTACT','POWER','DISCIPLINE','RUNNING'], difficulty: 'GROWTH', schoolId: 'H01', seasonYear: 2029 };

async function setup() {
  const { db, client } = await createTestDb();
  await seedAllowedSubject(db, owner); await seedAllowedSubject(db, 'other');
  const app = createApp({ db, auth: { allowDevBearer: true } });
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const get = (path: string, who = owner) => app.request(path, { headers: headers(who) });
  const create = (id: string, mode: string, payload?: unknown) => post('/api/game-creations', { creationId: id, mode, ...(payload === undefined ? {} : { creationSchemaVersion: 2, rulesVersion: '1.0.0', payload }) });
  return { db, client, post, get, create };
}

test('invalid new-game input never makes an empty slot, and retry creates the real player once', async t => {
  const f = await setup(); t.after(() => f.client.close());
  assert.equal((await f.create('career-1','CAREER',{...school, focus:[]})).status, 400);
  assert.equal((await f.db.select().from(gameSaves)).length, 0);
  assert.equal((await f.db.select().from(commandReceipts)).length, 0);
  const first = await f.create('career-1','CAREER',school);
  assert.equal(first.status, 200);
  const result = await json<{ saveId:string;revision:string;initialized:boolean }>(first);
  assert.equal(result.initialized, true); assert.equal(result.revision, '1');
  assert.deepEqual(await (await f.create('career-1','CAREER',school)).json(), result);
  const view = await json<{player:{name:string}}>(await f.get('/api/saves/'+result.saveId+'/screens/SCHOOL_CAREER'));
  assert.equal(view.player.name, '첫시즌');
  assert.equal((await f.create('career-1','CAREER',{...school, name:'다른선수'})).status,409);
  assert.equal((await f.get('/api/game-creations/career-1','other')).status,404);
  const polled = await f.get('/api/game-creations/career-1'); assert.equal(polled.status,200);
  assert.equal((await json<{saveId:string}>(polled)).saveId,result.saveId);
  assert.equal((await f.db.select().from(gameSaves)).length,1);
  assert.equal((await f.db.select().from(commandReceipts)).length,1);
  assert.equal((await f.post('/api/saves/' + result.saveId + '/commands', { commandId:'confirm', type:'CAREER_SCHOOL_CONFIRM_PLAYER',
    expectedRevision:1, payload:{careerRevision:0} })).status,200);
  assert.deepEqual(await (await f.create('career-1','CAREER',school)).json(), result, 'activation receipt is not current gameplay');
  assert.deepEqual(await (await f.get('/api/game-creations/career-1')).json(),result);
});

test('club is playable on the first create response; repeats bind the club selection', async t => {
  const f = await setup(); t.after(() => f.client.close());
  const results = await Promise.all([1,2].map(() => f.create('club-1','CLUB',{clubId:'LG'})));
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  const receipts = await Promise.all(results.map(r=>json<{saveId:string;revision:string;initialized:boolean}>(r)));
  assert.deepEqual(receipts[0],receipts[1]); assert.equal(receipts[0]?.revision,'1');
  assert.equal(receipts[0]?.initialized,true);
  assert.equal((await f.get('/api/saves/'+receipts[0]!.saveId+'/screens/S13')).status,200);
  assert.equal((await f.create('club-1','CLUB',{clubId:'HH'})).status,409);
  const [saved] = await f.db.select().from(gameSaves);
  assert.equal(saved!.mode,'CLUB'); assert.equal(saved!.revision,1n);
});

test('restoring a newly-created empty save does not change its engine state or stop native setup', async t => {
  const f = await setup(); t.after(() => f.client.close());
  const empty = await json<{saveId:string}>(await f.create('original','CAREER'));
  const before = await readOwnedSave(f.db, owner, empty.saveId);
  const snap = await json<{fileId:string;contentHash:string}>(await f.post('/api/saves/'+empty.saveId+'/backups',{requestId:'snapshot'}));
  const rr = {restoreRequestId:'job',backupId:snap.fileId,backupHash:snap.contentHash};
  const restored = await json<{targetSaveId:string}>(await f.post('/api/restores',rr));
  const copy = await readOwnedSave(f.db,owner,restored.targetSaveId);
  assert.deepEqual(copy?.state,before?.state);
  const seed = await f.post('/api/saves/'+restored.targetSaveId+'/commands',{commandId:'school',type:'CAREER_SCHOOL_CREATE',expectedRevision:0,payload:school});
  assert.equal(seed.status,200);
  assert.equal((await f.post('/api/restores',rr)).status,200);
  assert.equal((await f.get('/api/restores/job')).status,200);
  assert.equal((await f.db.select().from(gameSaves).where(eq(gameSaves.id, empty.saveId)))[0]?.revision,0n);
});

test('maximum accepted creation and restore ids can play commands on their resulting saves', async t => {
  const f = await setup(); t.after(() => f.client.close());
  const creationId = 'x'.repeat(128);
  const created = await f.create(creationId, 'CAREER', school);
  assert.equal(created.status, 200);
  const active = await json<{saveId: string}>(created);
  assert.equal((await f.get('/api/game-creations/' + creationId)).status, 200);
  const snap = await json<{fileId: string;contentHash: string}>(await f.post('/api/saves/' + active.saveId + '/backups', {requestId:'snap'}));
  const restore = await f.post('/api/restores', {restoreRequestId:'r'.repeat(128), backupId:snap.fileId, backupHash:snap.contentHash});
  assert.equal(restore.status, 201);
  const {targetSaveId} = await json<{targetSaveId:string}>(restore);
  const advanced = await f.post('/api/saves/' + targetSaveId + '/commands', {commandId:'confirm', type:'CAREER_SCHOOL_CONFIRM_PLAYER',
    expectedRevision:1, payload:{careerRevision:0}});
  assert.equal(advanced.status, 200);
});

test('version mismatch is not a legacy reservation; repeatable metadata migration changes no save', async t => {
  const f = await setup(); t.after(() => f.client.close());
  assert.equal((await f.post('/api/game-creations',{creationId:'bad',mode:'CAREER',payload:school})).status,400);
  assert.equal((await f.post('/api/game-creations',{creationId:'bad',mode:'CAREER',creationSchemaVersion:2,rulesVersion:'0.1',payload:school})).status,400);
  assert.equal((await f.db.select().from(gameSaves)).length,0);
  const {saveId} = await json<{saveId:string}>(await f.create('legacy','CAREER'));
  const saved = await readOwnedSave(f.db,owner,saveId);
  const migration = readFileSync(new URL('../../../packages/db/drizzle/0004_save_activation.sql', import.meta.url),'utf8');
  await f.client.exec(migration); await f.client.exec(M3_CORE_SQL);
  assert.deepEqual(await readOwnedSave(f.db,owner,saveId), saved);
  assert.equal((await f.create('legacy','CAREER',school)).status,409, 'do not overwrite a legacy save with unverifiable v2 choices');
});
