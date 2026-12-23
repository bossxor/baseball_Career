import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb, seedAllowedSubject } from '@playball/db';
import { createApp } from '../../api/src/app.js';
import { createHttpApi } from '../src/http.js';

test('an actual club save opens S16 without writing, then commits exactly one S14 exchange', async () => {
  const { db, client } = await createTestDb();
  try {
    await seedAllowedSubject(db, 'web-roster');
    const app = createApp({db, auth: {allowDevBearer:true}});
    const api = createHttpApi({baseUrl:'',getToken:()=>'dev:web-roster',transport:async(path,init)=>app.request(path,init)});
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
    const exchange = roster.rosterExchange!;
    const [demote, promotes] = Object.entries(exchange.eligible)[0]!;
    const promote = promotes[0]!;
    const payload = { demote, promote, gameRevision:exchange.gameRevision };
    // A direct link or page reload has no creation/home revision cache.
    const reopened = createHttpApi({baseUrl:'',getToken:()=>'dev:web-roster',transport:async(path,init)=>app.request(path,init)});
    await reopened.club(saveId, 'S14');
    await seedAllowedSubject(db, 'other-club-user');
    const otherOwner = createHttpApi({baseUrl:'',getToken:()=>'dev:other-club-user',transport:async(path,init)=>app.request(path,init)});
    await assert.rejects(otherOwner.club(saveId,'S14'), /SAVE_NOT_FOUND/);
    await assert.rejects(otherOwner.clubCommand(saveId,'other-swap','CLUB_FIRST_TEAM',payload), /SAVE_NOT_FOUND/);
    await reopened.clubCommand(saveId, 'swap-once', 'CLUB_FIRST_TEAM', payload);
    const changed = await api.club(saveId,'S14');
    assert.equal(changed.lines.find(line=>line.playerKey===demote)?.label,'2군');
    assert.equal(changed.lines.find(line=>line.playerKey===promote)?.label,'1군');
    await assert.rejects(reopened.clubCommand(saveId,'stale-swap','CLUB_FIRST_TEAM',payload), /CLUB_GAME_REVISION_CHANGED/);
    const after = await api.club(saveId,'S14');
    assert.equal(after.rosterExchange?.gameRevision,exchange.gameRevision+1);
  } finally { await client.close(); }
});
