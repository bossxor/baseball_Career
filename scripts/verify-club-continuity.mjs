/** Optional bounded L04 smoke. Run from a frozen checkout with Node 24 + tsx.
 * No database, external providers, or production persistence. Files contain only
 * deterministic, synthetic engine state; completion does not mean balance PASS. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, renameSync, mkdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { openClubLongRun, stepClubLongRun, encodeClubLongCheckpoint, decodeClubLongCheckpoint } from '../packages/engine/src/kbo-club-long-run.ts';
import { canonicalJson } from '../packages/engine/src/game.ts';
import { closeKboCompetitionDay } from '../packages/engine/src/kbo-day.ts';
import { recordTotals } from '../packages/engine/src/records.ts';
import { assertKboRecruitmentWorld } from '../packages/engine/src/kbo-draft.ts';

const seed = 'club-l04-bounded-week-20261229';
const targetDays = 7, midpointDays = 3;
const MAX_CALLS = 160, MAX_MS = 240_000, MAX_RAW = 48 * 1024 * 1024, MAX_GZIP = 16 * 1024 * 1024;
const root = process.cwd(), phase = process.argv[2], out = resolve(process.argv[3] ?? 'evidence');
mkdirSync(out, { recursive: true });
const started = performance.now();
const log = (event, detail={}) => console.log(JSON.stringify({ event, phase, elapsedMs: Math.round(performance.now()-started), ...detail }));
const sha = value => createHash('sha256').update(value).digest('hex');
function files(dir) { return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(dir,e.name)):[join(dir,e.name)]).sort(); }
function treeHash(paths) { const h=createHash('sha256');for(const p of paths.flatMap(files).sort()){h.update(relative(root,p));h.update('\0');h.update(readFileSync(p));}return h.digest('hex'); }
const identity={
 sourceHash:treeHash([join(root,'packages/engine/src'),join(root,'packages/rules/src'),join(root,'packages/rules/dist')]),
 lockHash:sha(readFileSync(join(root,'package-lock.json'))),
 runnerHash:sha(readFileSync(fileURLToPath(import.meta.url))),nodeVersion:process.version,seed,targetDays,midpointDays,
};
const days = cp => cp.game.days?.days.length ?? 0;
const pending = cp => cp.game.progress?.pendingGame;
const keys = cp => Object.keys(cp.game.records.games).sort();
const pendingInfo = cp => pending(cp)?{ game:pending(cp).job.game.input.simulationKey,playCursor:pending(cp).job.game.playCursor,league:pending(cp).leagueKey }:null;
const signature = cp => JSON.stringify([days(cp),keys(cp).length,pendingInfo(cp),cp.game.progress?.nextWorldDay,cp.game.phase]);
let calls=0, peakHeap=0;
function step(cp) {
  if(calls>=MAX_CALLS || performance.now()-started>MAX_MS)throw Error('SAFE_CUTOFF_WITHOUT_COMPLETE_RESULT');
  const prior=signature(cp), beforeDays=days(cp), beforeGames=cp.gamesPlayed;
  const next=stepClubLongRun(cp,1);calls++;
  assert.equal(next.gamesPlayed,keys(next).length,'L04 reports only committed game records');
  assert.ok(days(next)>=beforeDays && days(next)<=beforeDays+1,'single-day step cannot double close');
  assert.ok(next.gamesPlayed>=beforeGames,'records cannot disappear');
  assert.equal(next.seasonsClosed,0,'this is a partial first season');
  assert.equal(next.balance,'INCONCLUSIVE');assert.equal(next.report,'RUNNING');
  assert.notEqual(signature(next),prior,'a revision-only step is not actual progress');
  peakHeap=Math.max(peakHeap,process.memoryUsage().heapUsed);
  if(days(next)>beforeDays || calls%10===0)log('milestone',{calls,days:days(next),games:next.gamesPlayed,pending:pendingInfo(next),heapMiB:Math.round(peakHeap/1048576)});
  return next;
}
function toDays(cp,count) { while(days(cp)<count) cp=step(cp);assert.equal(days(cp),count);return cp; }
function rawState(cp) { const raw=Buffer.from(encodeClubLongCheckpoint(cp));assert.ok(raw.length<=MAX_RAW,'checkpoint exceeded bounded storage');return raw; }
function digestSubset(cp,subset) { return sha(canonicalJson(subset.map(k=>cp.game.records.games[k]))); }
function verifyClosed(cp) {
 const g=cp.game, ledger=g.days, records=g.records, schedule=[...g.schedule.KBO,...g.schedule.FUTURES];
 assert.equal(cp.gamesPlayed,keys(cp).length);assert.equal(cp.seasonsClosed,0);assert.equal(cp.balance,'INCONCLUSIVE');assert.equal(cp.report,'RUNNING');
 assert.equal(g.phase,'SEASON_PROGRESS');assert.equal(g.progress.pendingGame,null);assert.equal(ledger.days.length,targetDays);
 const first=Math.min(...schedule.map(x=>x.worldDay)),last=first+targetDays-1;
 assert.deepEqual(ledger.days.map(d=>d.day),Array.from({length:targetDays},(_,i)=>first+i));
 assert.equal(g.progress.nextWorldDay,last+1);
 const expected=schedule.filter(x=>x.worldDay>=first && x.worldDay<=last), expectedByKey=new Map(expected.map(x=>[x.simulationKey,x]));
 assert.deepEqual(keys(cp),[...expectedByKey.keys()].sort(),'exact scheduled games, no missing/extra games');
 assert.equal(records.revision,expected.length,'one record revision per completed game');
 const scheduledHealth=new Set(expected.flatMap(x=>[x.homeTeamKey,x.awayTeamKey].map(team=>JSON.stringify([x.simulationKey,`${x.leagueKey}:${team}`]))));
 const actualHealth=g.health.games.map(x=>JSON.stringify([x.evidence.gameKey,x.evidence.teamKey]));
 assert.equal(actualHealth.length,expected.length*2);
 assert.equal(new Set(actualHealth).size,actualHealth.length,'one health receipt per game/team');
 assert.deepEqual([...actualHealth].sort(),[...scheduledHealth].sort());
 const playersByDay=new Map();
 for(const [key,c] of Object.entries(records.games)){
  const e=expectedByKey.get(key);assert.ok(e);assert.equal(c.gameKey,key);assert.equal(c.worldDay,e.worldDay);
  assert.deepEqual(c.scope,{seasonKey:g.world.seasonKey,leagueKey:e.leagueKey,phase:'REGULAR'});
  const dayPlayers=playersByDay.get(c.worldDay)??new Set();
  for(const player of new Set([...Object.keys(c.batting),...Object.keys(c.pitching)])){assert.ok(!dayPlayers.has(player),'no player double-booked across leagues');dayPlayers.add(player);}
  playersByDay.set(c.worldDay,dayPlayers);
 }
 const leagues={};
 for(const leagueKey of ['KBO','FUTURES']){
  const leagueGames=expected.filter(x=>x.leagueKey===leagueKey).length;
  const totals=Object.values(recordTotals(records,{seasonKey:g.world.seasonKey,leagueKey,phase:'REGULAR'}).teams);
  const sum=key=>totals.reduce((n,r)=>n+r[key],0);
  assert.equal(sum('games'),leagueGames*2);assert.equal(sum('W'),sum('L'));assert.equal(sum('R'),sum('RA'));
  assert.equal(sum('T')%2,0);assert.ok(totals.every(x=>x.games===x.W+x.L+x.T));
  leagues[leagueKey]={games:leagueGames,wins:sum('W'),losses:sum('L'),ties:sum('T')/2,runs:sum('R')};
 }
 const duplicate=closeKboCompetitionDay(g.world,g.schedule,'',g.records,g.health,g.days,last);
 assert.equal(duplicate.duplicate,true);assert.equal(duplicate.world,g.world);assert.equal(duplicate.health,g.health);assert.equal(duplicate.days,g.days);
 assert.doesNotThrow(()=>assertKboRecruitmentWorld(g.world));
 assert.ok(Object.values(g.world.players).every(p=>p.fatigue>=0&&p.fatigue<=100));
 const raw=rawState(cp);
 return {seasonKey:g.world.seasonKey,days:ledger.days.map(d=>d.day),games:expected.length,leagues,recordRevision:records.revision,healthReceipts:actualHealth.length,worldPlayers:Object.keys(g.world.players).length,injuries:Object.keys(g.health.injuries).length,duplicateLastDay:true,reportedBalance:cp.balance,seasonsClosed:cp.seasonsClosed,checkpointRawBytes:raw.length,checkpointHash:sha(canonicalJson(cp)),rawHash:sha(raw),recordHash:sha(canonicalJson(records)),healthHash:sha(canonicalJson(g.health))};
}
const checkpoint=join(out,'midpoint.json.gz'), metadata=join(out,'midpoint-meta.json'), baseline=join(out,'baseline-summary.json');
if(phase==='baseline'){
 log('start',{identity,limits:{maxCalls:MAX_CALLS,maxMs:MAX_MS,maxRaw:MAX_RAW,maxGzip:MAX_GZIP}});
 const initial=openClubLongRun({runId:'L04',seed,clubId:'LG',difficulty:'REALISTIC'});
 let cp=toDays(initial,midpointDays);
 assert.equal(initial.gamesPlayed,0);assert.equal(initial.game.phase,'PRESEASON_SETUP');
 while(!pending(cp) && days(cp)<targetDays-1)cp=step(cp);
 assert.ok(pending(cp),'midpoint must include a real in-progress game (not just an empty checkpoint)');
 assert.ok(pending(cp).job.game.playCursor>0,'midpoint must preserve actual plate appearances');
 const raw=rawState(cp), compressed=gzipSync(raw,{level:1});assert.ok(compressed.length<=MAX_GZIP,'compressed checkpoint exceeded bounded storage');
 writeFileSync(checkpoint+'.tmp',compressed);renameSync(checkpoint+'.tmp',checkpoint);
 const priorKeys=keys(cp),priorDigest=digestSubset(cp,priorKeys);
 const meta={identity,checkpointHash:sha(raw),compressedHash:sha(compressed),rawBytes:raw.length,compressedBytes:compressed.length,days:days(cp),games:cp.gamesPlayed,pending:pendingInfo(cp),revision:cp.game.revision,priorKeys,priorDigest};
 writeFileSync(metadata,JSON.stringify(meta,null,2));log('midpoint_saved',{days:meta.days,games:meta.games,pending:meta.pending,rawBytes:meta.rawBytes,compressedBytes:meta.compressedBytes});
 const final=toDays(cp,targetDays);
 assert.equal(sha(rawState(cp)),meta.checkpointHash,'original saved midpoint is immutable');
 assert.equal(digestSubset(final,priorKeys),priorDigest,'all pre-checkpoint final games unchanged');
 const summary=verifyClosed(final);
 writeFileSync(baseline,JSON.stringify({identity,summary,calls,elapsedMs:Math.round(performance.now()-started),peakHeapMiB:Math.round(peakHeap/1048576)},null,2));
 log('baseline_complete',{calls,...summary,peakHeapMiB:Math.round(peakHeap/1048576)});
}else if(phase==='resume'){
 const meta=JSON.parse(readFileSync(metadata,'utf8')), expected=JSON.parse(readFileSync(baseline,'utf8'));
 assert.deepEqual(meta.identity,identity);assert.deepEqual(expected.identity,identity);
 assert.ok(statSync(checkpoint).size<=MAX_GZIP,'compressed checkpoint exceeded bound');
 const compressed=readFileSync(checkpoint);assert.equal(sha(compressed),meta.compressedHash);
 const raw=gunzipSync(compressed,{maxOutputLength:MAX_RAW});assert.equal(raw.length,meta.rawBytes);assert.equal(sha(raw),meta.checkpointHash);
 const cp=decodeClubLongCheckpoint(raw.toString('utf8'));
 assert.equal(days(cp),meta.days);assert.equal(cp.gamesPlayed,meta.games);assert.deepEqual(pendingInfo(cp),meta.pending);assert.equal(cp.game.revision,meta.revision);
 assert.equal(digestSubset(cp,meta.priorKeys),meta.priorDigest);
 log('midpoint_resumed',{days:days(cp),games:cp.gamesPlayed,pending:pendingInfo(cp),rawBytes:raw.length});
 const final=toDays(cp,targetDays);assert.equal(digestSubset(final,meta.priorKeys),meta.priorDigest,'prior final records preserved on process restart');
 const summary=verifyClosed(final);assert.deepEqual(summary,expected.summary,'fresh process resume matches complete uninterrupted game state');
 writeFileSync(join(out,'resume-summary.json'),JSON.stringify({identity,summary,calls,elapsedMs:Math.round(performance.now()-started),peakHeapMiB:Math.round(peakHeap/1048576)},null,2));
 log('resume_complete',{calls,...summary,peakHeapMiB:Math.round(peakHeap/1048576)});
}else throw Error('usage: verify-club-continuity.mjs baseline|resume [evidence-dir]');
