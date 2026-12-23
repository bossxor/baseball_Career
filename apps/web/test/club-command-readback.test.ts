import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, seedAllowedSubject } from '@playball/db';
import { createApp } from '../../api/src/app.js';
import { createHttpApi } from '../src/http.js';

test('a failed S14 readback replays exactly the original accepted command and skips S13', async () => {
  const {db,client}=await createTestDb();
  try {
    await seedAllowedSubject(db,'club-readback');
    const app = createApp({db,auth:{allowDevBearer:true}});
    const writes: string[]=[], reads:string[]=[];
    let inspect=false, failNextRoster=true;
    const api=createHttpApi({baseUrl:'',getToken:()=>'dev:club-readback', transport:async(path,init)=>{
      if (inspect && path.endsWith('/commands')) writes.push(String(init.body));
      if (inspect && path.includes('/screens/')) {
        reads.push(path.split('/screens/')[1]!);
        if (path.endsWith('/S14') && failNextRoster) {
          failNextRoster=false;return Response.json({code:'READBACK_UNAVAILABLE'},{status:503});
        }
      }
      return app.request(path,init);
    }});
    const {saveId}=await api.createClub({clubId:'LG',commandId:'readback-create'});
    const before=await api.club(saveId,'S14');
    const e=before.rosterExchange!, [demote, options]=Object.entries(e.eligible)[0]!;
    const promote=options[0]!, payload={demote,promote,gameRevision:e.gameRevision};
    inspect=true;
    const retry=()=>api.clubCommand(saveId,'one-exchange','CLUB_FIRST_TEAM',payload,{ screenId:'S14' });
    await assert.rejects(retry(),/READBACK_UNAVAILABLE/);
    const changed=await retry();
    assert.deepEqual(reads,['S14','S14']);
    assert.equal(writes.length,2);
    assert.equal(writes[0],writes[1]);
    assert.equal(changed.rosterExchange?.gameRevision,e.gameRevision+1);
    assert.equal(changed.lines.find(line=>line.playerKey===promote)?.label,'1군');
    // Existing callers still get S13; an explicit player query is not lost in the refresh.
    const card=await api.clubCommand(saveId,'lineup1','CLUB_LINEUP',{auto:true},{screenId:'S16',query:{playerKey:promote}});
    assert.equal(card.screenId,'S16');
    assert.equal(card.lines[0]?.label,'이름');
    assert.ok(reads.at(-1)?.startsWith('S16?playerKey='));
    assert.equal((await api.clubCommand(saveId,'lineup2','CLUB_LINEUP',{clear:true})).screenId,'S13');
  } finally {await client.close();}
});

test('fixture respects the requested readback, save boundary and same-id intent', async () => {
  const {createFixtureApi}=await import('../src/fixtures.js');
  const api=createFixtureApi();
  const a=await api.createClub({clubId:'LG',commandId:'club-a'});
  const b=await api.createClub({clubId:'LT',commandId:'club-b'});
  const reply=await api.clubCommand(a.saveId,'same-id','CLUB_LINEUP',{auto:true},{screenId:'S15'});
  assert.equal(reply.screenId,'S15');
  assert.equal((await api.clubCommand(a.saveId,'same-id','CLUB_LINEUP',{auto:true})).screenId,'S13');
  await assert.rejects(api.clubCommand(a.saveId,'same-id','CLUB_START',{}),/COMMAND_ID_REUSED/);
  assert.equal((await api.clubCommand(b.saveId,'same-id','CLUB_START',{})).screenId,'S13');
});
