import assert from 'node:assert/strict';
import test from 'node:test';
import { applyKboClubCommand, kboClubScreen } from '../src/kbo-club-command.js';
import { validateClubLineup } from '../src/kbo-club-game.js';

test('S15 manager edits a real lineup, preserving order, field and starter after a readback; stale or invalid edits do not apply', () => {
  const game=applyKboClubCommand(null,{type:'CLUB_CREATE',payload:{seed:'club-form',difficulty:'REALISTIC',clubId:'LG'}});
  const editor=kboClubScreen(game,'S15').lineupEditor!;
  assert.equal(editor.saved,false);
  assert.equal(editor.positions.length,9);
  const draft=structuredClone(editor.draft!), first=new Set(game.world.clubs.find(c=>c.id==='LG')!.firstTeam);
  assert.ok(Object.values(editor.options).flat().every(key=>first.has(key)));
  assert.ok(editor.starters.every(key=>first.has(key)));
  assert.ok(editor.starters.length>1);
  const nextDraft={...draft,battingOrder:[...draft.battingOrder].reverse(),startingPitcher:editor.starters.find(key=>key!==draft.startingPitcher)!};
  const command={type:'CLUB_LINEUP',payload:{draft:nextDraft,gameRevision:editor.gameRevision}};
  const next=applyKboClubCommand(game,command);
  assert.deepEqual(validateClubLineup(next,nextDraft),[]);
  assert.deepEqual(kboClubScreen(next,'S15').lineupEditor?.draft,nextDraft);
  assert.equal(kboClubScreen(next,'S15').lineupEditor?.saved,true);
  assert.throws(()=>applyKboClubCommand(next,command),/CLUB_GAME_REVISION_CHANGED/);
  assert.throws(()=>applyKboClubCommand(game,{type:'CLUB_LINEUP',payload:{draft:{...draft,dhKey:draft.fielders.SS},gameRevision:game.revision}}),/CLUB_LINEUP_INVALID/);
  for(const invalid of [{...draft,fielders:null},{...draft,battingOrder:null},[], 'incorrect']) {
    assert.throws(()=>applyKboClubCommand(game,{type:'CLUB_LINEUP',payload:{draft:invalid}}),/CLUB_LINEUP_INVALID/);
  }
});

test('S15 remains readable without a legal healthy automatic lineup and cannot suggest injured or illegal-position players', () => {
  const game=applyKboClubCommand(null,{type:'CLUB_CREATE',payload:{seed:'club-form-injury',difficulty:'REALISTIC',clubId:'LG'}});
  const current=game.world.clubs.find(club=>club.id==='LG')!.firstTeam;
  const injury={severity:'MILD' as const,remainingTeamGames:1,diagnosedGameKey:'fixture-game',seasonKey:game.world.seasonKey};
  const absent={...game,health:{...game.health,injuries:Object.fromEntries(current.map(k=>[k,injury]))}};
  const view=kboClubScreen(absent,'S15');
  assert.equal(view.lineupEditor?.draft,null);
  assert.equal(view.lineupEditor?.canAuto,false);
  assert.ok(!view.commands.some(command=>command.id==='auto'));
  assert.equal(view.lineupEditor?.starters.length,0);
  assert.ok(Object.values(view.lineupEditor!.options).every(ids=>!ids.length));
  const original=kboClubScreen(game,'S15').lineupEditor!;
  assert.ok(original.options.C!.every(k=>game.world.players[k]!.kind==='HITTER'&&game.world.players[k]!.throws!=='L'));
  assert.ok(original.starters.every(k=>game.world.players[k]!.kind==='PITCHER'&&game.world.players[k]!.position==='SP'));
});
