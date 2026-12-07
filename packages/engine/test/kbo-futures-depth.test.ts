import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmKboPreseasonPlan} from '../src/kbo-preseason.js';
import {confirmKboOpeningRoster} from '../src/kbo-opening-roster.js';
import {confirmKboSeasonSchedule} from '../src/kbo-schedule.js';
import {startKboRegularSeason,advanceKboCareer} from '../src/kbo-progress.js';
import type {KboCareer} from '../src/kbo-career-entry.js';
import {nextKboFreeAgentYear} from '../src/kbo-free-agents.js';
import {repairKboFuturesGameDepth} from '../src/kbo-npc-military.js';
import {validateHealthLedger} from '../src/health.js';
import {enteredKboCareer} from './fixtures.js';

const started=()=>{const e=enteredKboCareer('PITCHER'),p=confirmKboPreseasonPlan(e,e.revision),o=confirmKboOpeningRoster(p,p.revision),s=confirmKboSeasonSchedule(o,o.revision);return startKboRegularSeason(s,s.revision);};

// Regression for the native P11 run (2036 day 224): an AI Futures squad with exactly nine hitters aborted the whole day when one was hurt.
for(const kind of ['HITTER','PITCHER'] as const)for(const own of [false,true])test(`${own?'the protagonist club':'an AI club'} Futures squad short of healthy ${kind=='HITTER'?'hitters':'pitchers'} is refilled by the required-replacement rule instead of aborting the day`,()=>{
 const c=structuredClone(started()) as KboCareer;c.freeAgents=nextKboFreeAgentYear({worldKey:c.world.worldKey,seed:c.world.seed,seasonKey:c.world.seasonKey,difficulty:c.difficulty,registeredKeys:Object.keys(c.world.players)});
 const first=Math.min(...c.competitionSchedule!.leagues.FUTURES.map(g=>g.worldDay));
 const game=c.competitionSchedule!.leagues.FUTURES.find(g=>g.worldDay===first && (g.homeTeamKey===c.protagonistClubId||g.awayTeamKey===c.protagonistClubId)===own)!;
 const club=c.world.clubs.find(t=>t.id===(own?c.protagonistClubId:game.homeTeamKey))!,futures=()=>club.roster.filter(k=>!club.firstTeam.includes(k)).map(k=>c.world.players[k]!);
 const hitters=futures().filter(p=>p.kind===kind);
 for(const p of hitters.slice(kind==='HITTER'?8:0))c.health.injuries[p.simulationKey]={severity:'MILD',remainingTeamGames:30,diagnosedGameKey:'controlled-past-medical',seasonKey:c.world.seasonKey};
 const healthy=()=>futures().filter(p=>p.kind===kind && !Object.hasOwn(c.health.injuries,p.simulationKey)).length;
 assert.equal(healthy(),kind==='HITTER'?8:0);const before=club.roster.length,snapshot=JSON.stringify(c);
 const out=advanceKboCareer(c,c.revision,1);
 assert.equal(JSON.stringify(c),snapshot,'source career must not change');
 const next=out.career,after=next.world.clubs.find(t=>t.id===club.id)!;
 assert.ok(after.roster.length>before,'a replacement joins the club');
 const joined=after.roster.filter(k=>!club.roster.includes(k));
 assert.ok(joined.every(k=>after.firstTeam.indexOf(k)<0 && next.world.contracts[k]!.annualSalaryWon>0));
 assert.ok(Object.hasOwn(next.records.games,game.simulationKey),'the Futures game was played');
 const again=advanceKboCareer(JSON.parse(JSON.stringify(c)) as KboCareer,c.revision,1);
 assert.equal(JSON.stringify(again.career),JSON.stringify(out.career),'deterministic after JSON replay');
});

function injureFuturesPitchers(c:KboCareer,clubId:string):void {
 if(c.phaseContext.phase!=='SEASON_PROGRESS')throw new Error('EXPECTED_PROGRESS');
 const club=c.world.clubs.find(t=>t.id===clubId)!,keys=club.roster.filter(k=>!club.firstTeam.includes(k)&&c.world.players[k]!.kind==='PITCHER'),gameKey=`controlled-past-medical:${clubId}:${c.health.games.length}`;
 for(const key of keys)c.health.injuries[key]={severity:'MILD',remainingTeamGames:7,diagnosedGameKey:gameKey,seasonKey:c.world.seasonKey};
 c.health.games=[...c.health.games,{evidence:{gameKey,teamKey:`FUTURES:${clubId}`,seasonKey:c.world.seasonKey,day:c.phaseContext.nextWorldDay-1,roster:keys,appearances:keys.map(playerKey=>({playerKey,riskFatigue:81}))},result:{injured:keys,recovered:[]}}];
 validateHealthLedger(c.health);
}
function multipleShortClubs():KboCareer {
 const c=started();c.freeAgents=nextKboFreeAgentYear({worldKey:c.world.worldKey,seed:c.world.seed,seasonKey:c.world.seasonKey,difficulty:c.difficulty,registeredKeys:Object.keys(c.world.players)});
 for(const club of c.world.clubs.slice(0,2))injureFuturesPitchers(c,club.id);
 return c;
}
function finishDate(source:KboCareer,jsonResume=false):KboCareer {
 let c=source;
 for(let i=0;i<15;i++){
  const r=advanceKboCareer(jsonResume?JSON.parse(JSON.stringify(c)) as KboCareer:c,c.revision,1);c=r.career;
  if(r.stopReason!=='CHUNK_LIMIT'){assert.equal(r.stopReason,'DAY_CLOSED');return c;}
 }
 throw new Error('FUTURES_DEPTH_DATE_LIMIT');
}
test('one step prepares multiple Futures games with the ordered sweep result; a full date resumes independently from JSON',()=>{
 const source=multipleShortClubs(),snapshot=JSON.stringify(source),expected=structuredClone(source);
 for(const club of expected.world.clubs)repairKboFuturesGameDepth(expected,club.id);
 const first=advanceKboCareer(source,source.revision,1),c=first.career;
 const games=Object.values(c.records.games).filter(g=>g.scope.seasonKey===c.world.seasonKey&&g.scope.leagueKey==='FUTURES');
 assert.ok(games.length>=2,'same invocation must finish at least two Futures games');
 assert.deepEqual(c.world.clubs,expected.world.clubs,'all clubs receive replacements in the original club order');
 assert.deepEqual(c.world.contracts,expected.world.contracts);assert.deepEqual(c.freeAgents,expected.freeAgents);
 assert.deepEqual(c.world.rng,source.world.rng);assert.equal(c.world.seed,source.world.seed);
 assert.deepEqual(finishDate(source,true),finishDate(source));
 assert.equal(JSON.stringify(source),snapshot,'source career must remain detached');
});
test('a JSON-resumed pending game rechecks new same-date Futures shortages before preparing another game',()=>{
 const base=multipleShortClubs(),first=advanceKboCareer(base,base.revision,1).career;
 assert.equal(first.phaseContext.phase,'SEASON_PROGRESS');if(first.phaseContext.phase!=='SEASON_PROGRESS')throw new Error('EXPECTED_PROGRESS');
 assert.ok(first.phaseContext.pendingGame);const club=first.world.clubs.at(-1)!;
 injureFuturesPitchers(first,club.id);const source=JSON.parse(JSON.stringify(first)) as KboCareer,snapshot=JSON.stringify(source),before=club.roster.length;
 const out=advanceKboCareer(source,source.revision,1).career;
 assert.ok(out.world.clubs.find(t=>t.id===club.id)!.roster.length>before,'pending-game resume cannot reuse an earlier invocation repair proof');
 assert.deepEqual(out,advanceKboCareer(first,first.revision,1).career);assert.equal(JSON.stringify(source),snapshot);
});
