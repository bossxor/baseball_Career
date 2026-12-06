import {createHash} from 'node:crypto';
import {createCareerTraitLedger,refreshCareerTraits,settleStarterSeasonTraits} from '../src/high-school-traits.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {preparedUsCareer} from './us-fixtures.js';
import {startUsRegularSeason,advanceUsCareer,advanceUsCareerRun,usSeasonView,usCompetitionGameWorld,usGameContext,US_LEVELS} from '../src/us-season.js';
import {usCareerView} from '../src/us-career-entry.js';
import {canonicalJson} from '../src/game.js';
import {canonicalSeal} from '../src/canonical-seal.js';
import {correctCareerGameContribution} from '../src/career-record-correction.js';
import {prepareUsRosters} from '../src/us-roster-repair.js';
import {assertActiveUsRosterWorld} from '../src/us-career-entry.js';
import {auditUsClosedDays,settleUsSeasonGrowth} from '../src/us-growth.js';
import type {UsCareer} from '../src/us-career-entry.js';
import type {GameContribution,RecordScope} from '../src/records.js';
import {emptyBatting,emptyPitching} from '../src/stats.js';
function closeOne(c:UsCareer){for(let i=0;i<200;i++){const r=advanceUsCareer(c,c.revision);assert.ok(r.plateAppearances<=1000);assert.ok(r.completedInnings<=20);assert.notEqual(r.stopReason,'ENGINE_LIMIT');assert.notEqual(r.stopReason,'ROSTER_DECISION_REQUIRED');c=r.career;if(r.daysClosed)return c;}throw Error('did not close');}
test('US live startup projects only participating teams and keeps registrations, contracts and source immutable',()=>{
 const c=preparedUsCareer(),raw=canonicalJson(c),next=startUsRegularSeason(c,c.revision);assert.equal(canonicalJson(c),raw);assert.equal(next.schemaVersion,2);assert.equal(next.phaseContext.phase,'SEASON_PROGRESS');assert.deepEqual(next.contract,c.contract);assert.deepEqual(next.income,c.income);assert.equal(next.season!.days.length,0);const game=c.seasonSchedule!.leagues.ROOKIE[0]!,w=usCompetitionGameWorld(next,'ROOKIE',game);assert.equal(w.schools.length,2);assert.ok(Object.keys(w.players).length<60);assert.equal(Object.keys(next.world.players).length,3421);assert.throws(()=>startUsRegularSeason(next,next.revision));assert.equal(usCareerView(next).phase,'SEASON_PROGRESS');assert.ok(!JSON.stringify(usSeasonView(next)).includes('potential'));
});
test('legacy calendar1 first date keeps all75 real games, salary and original pre-cache trait golden hashes',()=>{
 const legacy=preparedUsCareer('HITTER','calendar-1'),opened=startUsRegularSeason(legacy,legacy.revision),raw=canonicalJson(opened),first=advanceUsCareer(opened,opened.revision);assert.equal(canonicalJson(opened),raw);assert.equal(first.daysClosed,0);assert.equal(first.career.season!.paidUsd,0);assert.ok(first.career.phaseContext.phase==='SEASON_PROGRESS');assert.ok(first.career.phaseContext.pendingGame);const done=closeOne(first.career),games=Object.values(done.records.games).filter(g=>g.scope.seasonKey===done.world.seasonKey);assert.equal(games.length,75);assert.equal(done.season!.days.length,1);assert.equal(done.season!.payroll.length,1);assert.equal(done.season!.paidUsd,Math.floor(30000/(done.season!.lastDay-done.season!.firstDay+1)));assert.equal(done.income.filter(e=>e.kind==='SIGNING_BONUS').length,1);assert.equal(games.reduce((n,g)=>n+Number(!!g.batting[done.protagonistKey])+Number(!!g.pitching[done.protagonistKey]),0)<=1,true);assert.ok(Object.values(done.world.repertoires).some(r=>r.ledger.entries.length>0));
 const ordered=US_LEVELS.flatMap(l=>done.seasonSchedule!.leagues[l].filter(g=>g.worldDay===done.season!.firstDay).map(g=>done.records.games[g.simulationKey]!));assert.equal(done.season!.days[0]!.evidence,canonicalSeal(ordered));auditUsClosedDays(done);
 const g=ordered.find(row=>Object.values(row.batting).some(b=>b.H>b.loadedHits))!,hitter=Object.keys(g.batting).find(k=>g.batting[k]!.H>g.batting[k]!.loadedHits)!,replacement=structuredClone(g);replacement.batting[hitter]!.loadedHits++;
 const command={correctionId:'sealed-day-test',expectedRevision:done.revision,expectedRecordRevision:done.records.revision,beforeEvidence:canonicalJson(g),contribution:replacement},corrected=correctCareerGameContribution(done,command);
 assert.match(corrected.receipt.afterDayEvidence,/^sha256:/);auditUsClosedDays(corrected.career);
 const legacyDay=structuredClone(done);legacyDay.season!.days[0]!.evidence=canonicalJson(ordered);assert.doesNotThrow(()=>correctCareerGameContribution(legacyDay,command));
 const forged=structuredClone(done);forged.season!.days[0]!.evidence='sha256:'+'0'.repeat(64);assert.throws(()=>correctCareerGameContribution(forged,command),/EVIDENCE_CHANGED/);
 // Golden outputs were captured from the pre-cache implementation on these same75 native games.
 const source=structuredClone(done);source.traits=createCareerTraitLedger();const pitcher=games.flatMap(g=>Object.keys(g.pitching).filter(k=>g.pitching[k]!.starts>0))[0]!;source.traits.starterStreaks={[pitcher]:{lastSeasonIndex:Number(done.world.seasonKey)-1,streak:4}};const digest=(value:unknown)=>createHash('sha256').update(canonicalJson(value)).digest('hex');assert.equal(digest(refreshCareerTraits(source,done.season!.firstDay,US_LEVELS)),'9b234e56f6009e5319c9c34403eb15e5c8ff21fc748574360221444f29fab492');assert.equal(digest(settleStarterSeasonTraits(source,done.season!.firstDay)),'bfb2674b180ef85031c6c331e3cbcceb3938c4d371ee33411427d6382c424d1d');

});
test('US partial-game JSON resume equals continuous chunks, rejects stale revisions and corrupted pending provenance',()=>{
 const c=startUsRegularSeason(preparedUsCareer('PITCHER'),preparedUsCareer('PITCHER').revision),r=advanceUsCareer(c,c.revision),restored=JSON.parse(JSON.stringify(r.career)) as UsCareer,plain=advanceUsCareer(r.career,r.career.revision),copy=advanceUsCareer(restored,restored.revision);assert.deepEqual(copy,plain);assert.throws(()=>advanceUsCareer(r.career,r.career.revision-1),/REVISION/);const bad=structuredClone(r.career);if(bad.phaseContext.phase!=='SEASON_PROGRESS'||!bad.phaseContext.pendingGame)throw Error('missing partial');bad.phaseContext.pendingGame.job.worldDay++;assert.throws(()=>advanceUsCareer(bad,bad.revision),/PROGRESS/);const income=structuredClone(r.career);income.income=[...income.income,{entryKey:'forged',currency:'USD',amount:500,kind:'SALARY',seasonKey:income.world.seasonKey,day:31}];assert.throws(()=>advanceUsCareer(income,income.revision),/PAYROLL/);
});
test('US multi-game advances own their record map and preserve historical row identity and insertion order',()=>{
 const prepared=preparedUsCareer(),source=startUsRegularSeason(prepared,prepared.revision);
 const before=canonicalJson(source),oldKeys=Object.keys(source.records.games);
 Object.freeze(source.records.games);Object.freeze(source.records);
 const first=advanceUsCareer(source,source.revision),keys=Object.keys(first.career.records.games);
 assert.equal(canonicalJson(source),before);
 assert.notEqual(first.career.records.games,source.records.games);
 assert.deepEqual(keys.slice(0,oldKeys.length),oldKeys);
 assert.ok(keys.length>oldKeys.length+1);
 assert.equal(first.career.records.revision,source.records.revision+keys.length-oldKeys.length);
 for(const key of oldKeys)assert.equal(first.career.records.games[key],source.records.games[key]);
 for(const key of keys.slice(oldKeys.length))assert.deepEqual(Object.getOwnPropertyDescriptor(first.career.records.games,key),{value:first.career.records.games[key],writable:true,enumerable:true,configurable:true});
 assert.deepEqual(advanceUsCareer(source,source.revision),first);
 const firstBefore=canonicalJson(first.career);
 Object.freeze(first.career.records.games);Object.freeze(first.career.records);
 const second=advanceUsCareer(first.career,first.career.revision);
 assert.equal(canonicalJson(first.career),firstBefore);
 for(const key of keys)assert.equal(second.career.records.games[key],first.career.records.games[key]);
});

test('US pending commit rejects a same-date player record from another league without publishing partial state',()=>{
 const prepared=preparedUsCareer(),started=startUsRegularSeason(prepared,prepared.revision);
 const source=advanceUsCareer(started,started.revision).career;
 if(source.phaseContext.phase!=='SEASON_PROGRESS'||!source.phaseContext.pendingGame)throw Error('missing partial');
 const pending=source.phaseContext.pendingGame;
 const prior=Object.values(source.records.games).find(row=>Object.keys(row.batting).length>0)!;
 const collision=structuredClone(prior),hitter=Object.keys(collision.batting)[0]!;
 const player=pending.job.game.input.teams[0].lineup[0]!.simulationKey;
 collision.gameKey='controlled-other-league';collision.worldDay=source.phaseContext.nextWorldDay;
 collision.scope={seasonKey:source.world.seasonKey,leagueKey:pending.level==='ROOKIE'?'A':'ROOKIE',phase:'REGULAR'};
 collision.batting={[player]:collision.batting[hitter]!};
 collision.batterSplits={[player]:collision.batterSplits[hitter]!};collision.pitching={};collision.pitcherSplits={};collision.matchups={};
 source.records={...source.records,games:{...source.records.games,[collision.gameKey]:collision}};
 const before=canonicalJson(source);
 assert.throws(()=>advanceUsCareer(source,source.revision),/DOUBLE_BOOKED_PLAYER/);
 assert.equal(canonicalJson(source),before);
});
test('US game context keeps rotation appearances, the stable batting block and transferred pitcher workload',()=>{
 const c=preparedUsCareer(),scheduled=c.seasonSchedule!.leagues.ROOKIE[0]!;
 const world=usCompetitionGameWorld(c,'ROOKIE',scheduled),club=world.schools[0]!;
 const hitter=club.roster.find(key=>world.players[key]!.kind==='HITTER')!;
 const rotation=club.roster.filter(key=>world.players[key]!.position==='SP').sort(),pitcher=rotation[0]!;
 const scope={seasonKey:c.world.seasonKey,leagueKey:'ROOKIE',phase:'REGULAR'} satisfies RecordScope;
 const team={games:1,W:1,L:0,T:0,R:1,RA:0};
 const pitchSplit={BF:0,outs:0,AB:0,H:0,TB:0,HR:0,BB:0,HBP:0,K:0};
 function row(gameKey:string,worldDay:number,pa:number,recordScope:RecordScope=scope,teamKey=club.id,pitcherKey=pitcher,outs=1):GameContribution {
  const batting={...emptyBatting(),PA:pa,AB:pa,twoB:0,threeB:0,games:1,fieldingGames:1,loadedHits:0,walkoffHits:0,extraHomeSuccesses:0};
  const battingSplit={PA:0,AB:0,H:0,BB:0,HBP:0,K:0,TB:0,HR:0,twoB:0,threeB:0,RBI:0};
  const pitching={...emptyPitching(),BF:outs,outs,games:1,starts:0,starterOuts:0,loadedBF:0,W:0,L:0,SV:0,HLD:0,BS:0,shutouts:0};
  return {gameKey,worldDay,scope:recordScope,teams:{[teamKey]:team},batting:{[hitter]:batting},pitching:{[pitcherKey]:pitching},
   batterSplits:{[hitter]:{L:battingSplit,R:{...battingSplit,PA:pa,AB:pa}}},pitcherSplits:{[pitcherKey]:{L:pitchSplit,R:{...pitchSplit,BF:outs,AB:outs,outs}}},matchups:{}};
 }
 const rows=Array.from({length:18},(_,i)=>row('start-'+i,i+1,1));
 rows.push(row('z',19,10),row('a',19,20),row('b',19,30));
 rows.push(row('postseason',20,99,{...scope,phase:'POSTSEASON'}));
 rows.push(row('past-season',1,99,{...scope,seasonKey:String(Number(scope.seasonKey)-1)}));
 rows.push(row('other-level',1,99,{...scope,leagueKey:'A'}));
 rows.push(row('old-club',20,99,scope,'TRADED_FROM',pitcher,2));
 rows.push(row('unrelated',20,99,scope,'UNRELATED','other-pitcher',5));
 c.records={revision:rows.length,games:Object.fromEntries(rows.map(g=>[g.gameKey,g]))};
 const context=usGameContext(c,world);
 assert.equal(context.starters[club.id],rotation[22%rotation.length]);
 assert.equal(context.recentBatting[hitter]?.PA,48);
 assert.deepEqual(context.recentPitchingOuts,{[pitcher]:23});
});
test('US injury repair first borrows inside the organization without fabricating players or changing26 MLB seats',()=>{
 const c=startUsRegularSeason(preparedUsCareer(),preparedUsCareer().revision),g=c.seasonSchedule!.leagues.ROOKIE[0]!,org=c.world.organizations.find(o=>o.id===g.homeTeamKey)!;for(const k of org.levels.ROOKIE.filter(k=>c.world.players[k]!.kind==='HITTER').slice(0,6))c.health.injuries[k]={severity:'MAJOR',remainingTeamGames:null,diagnosedGameKey:'controlled-unavailable',seasonKey:c.world.seasonKey};const raw=canonicalJson(c),next=structuredClone(c);prepareUsRosters(next,next.season!.firstDay);assert.equal(Object.keys(next.world.players).length,3421);assert.ok(next.season!.emergency!.loans.length>0);assert.equal(next.world.organizations.find(o=>o.id===org.id)!.levels.MLB.length,26);assert.equal(next.season!.paidUsd,0);assertActiveUsRosterWorld(next.world);assert.equal(canonicalJson(c),raw);
});

test('US exhausted organization uses minimum low-ability replacements, reserves injured identities and restores them after recovery',()=>{
 const c=startUsRegularSeason(preparedUsCareer(),preparedUsCareer().revision),org=c.world.organizations[0]!;for(const level of ['ROOKIE','A','AA','AAA','MLB'] as const)for(const key of org.levels[level])if(c.world.players[key]!.kind==='HITTER')c.health.injuries[key]={severity:'MAJOR',remainingTeamGames:null,diagnosedGameKey:'controlled-unavailable',seasonKey:c.world.seasonKey};const oldKeys=new Set(Object.keys(c.world.players));prepareUsRosters(c,c.season!.firstDay);const registry=c.season!.emergency!,added=Object.keys(c.world.players).filter(k=>!oldKeys.has(k));assert.ok(added.length>0);assert.ok(added.length<=45);assertActiveUsRosterWorld(c.world);assert.equal(org.levels.MLB.length,26);for(const k of oldKeys)assert.ok(c.world.players[k]);for(const k of added){const score=Object.values(c.world.players[k]!.abilities).reduce((a,b)=>a+b,0)/60000;assert.ok(score>=35&&score<=45);}for(const e of Object.values(registry.entries))delete c.health.injuries[e.replacedKey];prepareUsRosters(c,c.season!.firstDay+1);assert.ok(Object.values(registry.entries).every(e=>e.releasedDay!==null));assertActiveUsRosterWorld(c.world);assert.ok(added.every(k=>c.world.reserves![org.id]!.includes(k)));
});
test('US growth refuses unfinished seasons, and payroll mutations cannot mint future or duplicate salary',()=>{
 const c=startUsRegularSeason(preparedUsCareer(),preparedUsCareer().revision);assert.throws(()=>settleUsSeasonGrowth(c,c.revision),/NOT_CLOSED/);auditUsClosedDays(c);const bad=structuredClone(c);bad.season!.paidUsd=1;bad.season!.payroll=[{day:bad.season!.firstDay,amount:1,entryKey:'fake'}];assert.throws(()=>advanceUsCareer(bad,bad.revision),/PAYROLL|SEASON/);
});


test('batch continuation obeys the caller budget and resumes from the exact first chunk',()=>{
 const source=preparedUsCareer(),started=startUsRegularSeason(source,source.revision);
 const first=advanceUsCareer(started,started.revision,7);
 let checks=0;
 const batch=advanceUsCareerRun(started,started.revision,30,()=>{checks++;return false;});
 assert.equal(checks,1);
 assert.equal(batch.stopReason,first.stopReason);
 assert.equal(batch.daysClosed,first.daysClosed);
 assert.deepEqual(batch.career,first.career);
 const second=advanceUsCareer(first.career,first.career.revision,7);
 let continuationChecks=0;
 const continued=advanceUsCareerRun(started,started.revision,30,()=>++continuationChecks===1);
 assert.equal(continuationChecks,2);
 assert.equal(continued.daysClosed,first.daysClosed+second.daysClosed);
 assert.deepEqual(continued.career,second.career);
});
