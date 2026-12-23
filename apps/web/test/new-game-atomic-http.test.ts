import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, seedAllowedSubject, gameSaves } from '@playball/db';
import { createApp } from '../../api/src/app.js';
import { createHttpApi } from '../src/http.js';

test('after the committed create response is lost, a new web client repeats one POST and resumes the same playable save', async t => {
  const { db, client } = await createTestDb(); t.after(() => client.close());
  const subject = 'web-atomic';
  await seedAllowedSubject(db, subject);
  const app = createApp({db, auth:{allowDevBearer:true}});
  const calls: string[] = []; let drop = true;
  const makeClient = () => createHttpApi({baseUrl:'',getToken:()=> 'dev:' + subject,transport:async(path,init) => {
    calls.push(path);
    const response = await app.request(path, init);
    if (drop) { drop = false; assert.equal(response.status,200); throw Error('response lost after commit'); }
    return response;
  }});
  const player = { commandId:'web-school', name:'웹선수', kind:'HITTER' as const, position:'CF', throws:'R' as const, bats:'L' as const,
    pitchForm:null, archetype:'BALANCED', focus:['CONTACT','POWER','DISCIPLINE','RUNNING'],
    school:{schoolId:'H02',seasonYear:2027,difficulty:'GROWTH' as const,secondaryPitch:null} };
  await assert.rejects(makeClient().create(player),/response lost/);
  const school = await makeClient().create(player);
  const club = await makeClient().createClub({commandId:'web-club',clubId:'LG'});
  assert.notEqual(school.saveId,club.saveId);
  assert.deepEqual(calls,['/api/game-creations','/api/game-creations','/api/game-creations']);
  assert.equal((await makeClient().career(school.saveId)).protagonist.name,'웹선수');
  assert.equal((await makeClient().club(club.saveId,'S13')).screenId,'S13');
  const saves = await db.select({id:gameSaves.id,rev:gameSaves.revision}).from(gameSaves);
  assert.equal(saves.length,2); assert.ok(saves.every(s=>s.rev===1n));
});
