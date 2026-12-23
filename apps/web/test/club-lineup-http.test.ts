import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb, seedAllowedSubject } from '@playball/db';
import { createApp } from '../../api/src/app.js';
import { createHttpApi } from '../src/http.js';

test('an owned S15 lineup edits the order, defense and starter in the actual save; stale and illegal edits do not advance it', async () => {
  const {db,client}=await createTestDb();
  try {
    await seedAllowedSubject(db,'club-lineup');
    const app=createApp({db,auth:{allowDevBearer:true}});
    const api=createHttpApi({baseUrl:'',getToken:()=>'dev:club-lineup',transport:async(path,init)=>app.request(path,init)});
    const {saveId}=await api.createClub({clubId:'LG',commandId:'lineup-create'});
    const before=(await api.club(saveId,'S15')).lineupEditor!, suggested=before.draft!;
    const reserve=before.options.DH!.find(key=>!suggested.battingOrder.includes(key))!;
    assert.ok(reserve);
    const draft={...suggested, dhKey:reserve, battingOrder:[...suggested.battingOrder].reverse().map(k=>k===suggested.dhKey?reserve:k),
      startingPitcher:before.starters.find(k=>k!==suggested.startingPitcher)!};
    const payload={draft,gameRevision:before.gameRevision};
    const accepted=await api.clubCommand(saveId,'manual-form','CLUB_LINEUP',payload,{screenId:'S15'});
    assert.deepEqual(accepted.lineupEditor?.draft,draft);
    assert.equal(accepted.lineupEditor?.saved,true);
    await assert.rejects(api.clubCommand(saveId,'stale-form','CLUB_LINEUP',payload,{screenId:'S15'}),/CLUB_GAME_REVISION_CHANGED/);
    await assert.rejects(api.clubCommand(saveId,'illegal-form','CLUB_LINEUP',{draft:{...draft,dhKey:draft.fielders.C},gameRevision:before.gameRevision+1},{screenId:'S15'}),/CLUB_LINEUP_INVALID/);
    assert.equal((await api.club(saveId,'S15')).lineupEditor?.gameRevision,before.gameRevision+1);
  } finally {await client.close();}
});
