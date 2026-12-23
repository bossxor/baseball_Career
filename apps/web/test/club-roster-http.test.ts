import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb, seedAllowedSubject } from '@playball/db';
import { createApp } from '../../api/src/app.js';
import { createHttpApi } from '../src/http.js';

test('an actual club save opens selected S14 identities through S16 without changing the save', async () => {
  const { db, client } = await createTestDb();
  try {
    await seedAllowedSubject(db, 'web-roster');
    const app = createApp({db, auth: {allowDevBearer:true}});
    const api = createHttpApi({baseUrl:'',getToken:()=>'dev:web-roster',transport:(path,init)=>app.request(path,init)});
    const { saveId } = await api.createClub({ commandId:'roster-1223', clubId:'LG' });
    const revision = (await api.home()).saves[0]!.revision;
    const roster = await api.club(saveId, 'S14');
    assert.equal(roster.lines.length, 50);
    for (const row of [roster.lines[0]!, roster.lines.at(-1)!]) {
      assert.ok(row.playerKey);
      const card=await api.club(saveId,'S16',{ playerKey:row.playerKey });
      const name=row.value.split(' · ')[0]!;
      assert.ok(card.lines.some(line => line.label==='이름' && line.value.startsWith(name+' · ')));
      assert.ok(card.lines.some(line => line.label==='계약' && line.value.includes('원')));
    }
    await assert.rejects(api.club(saveId,'S16',{playerKey:'removed'}),/CLUB_PLAYER_NOT_FOUND/);
    assert.equal((await api.home()).saves[0]!.revision,revision);
  } finally { await client.close(); }
});
