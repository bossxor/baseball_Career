import assert from 'node:assert/strict';
import test from 'node:test';
import { CLUB_LONG_RUN_PLAN, decodeClubLongCheckpoint, encodeClubLongCheckpoint, openClubLongRun, stepClubLongRun } from '../src/kbo-club-long-run.js';

test('L01-L12 stay planned and an L04 checkpoint resumes without a balance pass', () => {
  assert.deepEqual(CLUB_LONG_RUN_PLAN.map(([id]) => id), ['L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08', 'L09', 'L10', 'L11', 'L12']);
  assert.throws(() => openClubLongRun({ runId: 'L01', seed: 's', clubId: 'LG', difficulty: 'REALISTIC' }), /LONG_RUN_NOT_WIRED/);
  const opened = openClubLongRun({ runId: 'L04', seed: 'm6h', clubId: 'LG', difficulty: 'REALISTIC' });
  assert.equal(opened.balance, 'INCONCLUSIVE');
  assert.equal(opened.gamesPlayed, 0);
  assert.equal(opened.seasonsTarget, 50);
  const held = stepClubLongRun(opened, 0);
  assert.equal(held.game.revision, opened.game.revision);
  assert.equal(held.game.phase, 'PRESEASON_SETUP');
  const restored = decodeClubLongCheckpoint(encodeClubLongCheckpoint(held));
  assert.equal(restored.game.creationKey, opened.game.creationKey);
  assert.equal(restored.gamesPlayed, 0);
  const forged = JSON.parse(encodeClubLongCheckpoint(opened)) as { balance: string };
  forged.balance = 'PASSED';
  assert.throws(() => decodeClubLongCheckpoint(JSON.stringify(forged)), /LONG_RUN_NOT_JUDGED/);
});

test('L04 rolls a closed season once and cannot silently stall at review or claim balanced',()=>{
 const checkpoint=openClubLongRun({runId:'L04',seed:'season-roll',clubId:'LG',difficulty:'REALISTIC'});
 // Controlled regular-season end. From here the runner must play the actual PS, P12, settle and start the next year.
 const g=stepClubLongRun(checkpoint,1).game;
 const scheduled=Object.values(g.schedule).flat().map(row=>row.worldDay),first=Math.min(...scheduled),last=Math.max(...scheduled);
 g.days={...g.days!,days:Array.from({length:last-first+1},(_,i)=>({day:first+i,evidence:'fixture:regular-day',result:{injured:[],recovered:[]}}))};
 g.phase='SEASON_REVIEW';delete g.progress;
 let state={...checkpoint,game:g};
 state=stepClubLongRun(state,1);assert.equal(state.game.phase,'POSTSEASON_PROGRESS');
 for(let i=0;state.game.world.seasonKey==='2027';i++){assert.ok(i<250);const previous=state.game.revision;state=stepClubLongRun(state,1);assert.ok(state.game.revision>previous);}
 assert.equal(state.seasonsClosed,1);assert.equal(state.game.seasons?.length,1);
 assert.ok(state.game.seasons![0]!.championKey);assert.equal(state.game.clubTournaments![0]!.bracket.results.length,34);
 assert.equal(state.game.world.seasonKey,'2028');assert.equal(state.balance,'INCONCLUSIVE');
 assert.equal(decodeClubLongCheckpoint(encodeClubLongCheckpoint(state)).seasonsClosed,1);
});

test('real L04 opening days: one unmodified seed, official KBO/Futures results, deterministic JSON continuation',()=>{
 let state=openClubLongRun({runId:'L04',seed:'club-proof-20261223',clubId:'LG',difficulty:'REALISTIC'});
 while((state.game.days?.days.length??0)<2){assert.ok(state.game.revision<60);state=stepClubLongRun(state,1);}
 assert.equal(state.seasonsClosed,0);assert.equal(state.balance,'INCONCLUSIVE');
 const rows=Object.values(state.game.records.games);assert.ok(rows.some(g=>g.scope.leagueKey==='KBO'));assert.ok(rows.some(g=>g.scope.leagueKey==='FUTURES'));
 const reloaded=decodeClubLongCheckpoint(encodeClubLongCheckpoint(state)),a=stepClubLongRun(state,1),b=stepClubLongRun(reloaded,1);
 assert.deepEqual(a.game.records.games,b.game.records.games);assert.deepEqual(a.game.days,b.game.days);
 assert.equal(a.gamesPlayed,b.gamesPlayed);assert.equal(a.balance,'INCONCLUSIVE');
});
