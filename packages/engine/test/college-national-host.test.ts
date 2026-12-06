import test from 'node:test';
import assert from 'node:assert/strict';
import {enrolledCollegeCareer} from './fixtures.js';
import {advanceCollegeLeagueHost,advanceNpcLeagueHost,advanceNpcLeagueHostRun,assertNpcLeagueHost,createCollegeLeagueHost,createNpcLeagueHost,npcHostPostseasonEndDay} from '../src/college-national-host.js';
import {canonicalJson} from '../src/game.js';
import {closeKboClubSeason} from '../src/kbo-club-year.js';

const continuable=['CHUNK_LIMIT','DAY_CLOSED','HEALTH_CHANGE','STARTED','POSTSEASON_STARTED','GAME_FINAL','POSTSEASON_COMPLETE','SEASON_REVIEW','YEAR_CLOSED','NEXT_YEAR'];
function regularHost(){
 const owner={worldKey:'host-owned-fixed',seed:'host-owned-seed',seasonKey:'2030',playerKey:'own',difficulty:'REALISTIC' as const};
 const host=createNpcLeagueHost(owner,2030,'calendar-2'),first=Math.min(...[...host.game.schedule.KBO,...host.game.schedule.FUTURES].map(g=>g.worldDay));
 return {owner,host,target:{seasonKey:owner.seasonKey,stopDay:first+2}};
}

test('owned NPC run matches every detached JSON step and clones the full club root once for twenty games',()=>{
 const {owner,host,target}=regularHost(),before=canonicalJson(host);
 let expected=host,steps=0;
 let reason:string;
 do{const result=advanceNpcLeagueHost(JSON.parse(JSON.stringify(expected)) as typeof host,expected.revision,owner,target);expected=result.host;reason=result.stopReason;steps++;}while(continuable.includes(reason)&&steps<100);
 assert.equal(reason,'TARGET_REACHED');assert.equal(Object.keys(expected.game.records.games).length,20);
 const clone=globalThis.structuredClone;let rootClones=0,callbacks=0,result:ReturnType<typeof advanceNpcLeagueHostRun>;
 globalThis.structuredClone=<T>(value:T,options?:Parameters<typeof clone>[1]):T=>{
  if(value!==null&&typeof value==='object'&&'creationKey' in value&&'records' in value&&'schedule' in value)rootClones++;
  return clone(value,options);
 };
 try{result=advanceNpcLeagueHostRun(host,host.revision,owner,target,()=>{callbacks++;return true;});}finally{globalThis.structuredClone=clone;}
 assert.equal(result.stopReason,reason);assert.equal(canonicalJson(result.host),canonicalJson(expected));
 assert.equal(rootClones,1);assert.equal(callbacks,steps-1);assert.equal(canonicalJson(host),before);
 assertNpcLeagueHost(result.host,owner,result.host.revision);
 const key=Object.keys(result.host.game.world.players)[0]!;result.host.game.world.players[key]!.fatigue++;
 assert.equal(canonicalJson(host),before);
});

test('owned NPC run preserves callback budget, JSON resume, terminal stop and failure atomicity',()=>{
 const {owner,host,target}=regularHost(),before=canonicalJson(host);let expected=host,reason='';
 for(let i=0;i<3;i++){const result=advanceNpcLeagueHost(expected,expected.revision,owner,target);expected=result.host;reason=result.stopReason;}
 let checks=0;const partial=advanceNpcLeagueHostRun(host,host.revision,owner,target,()=>++checks<3);
 assert.equal(partial.stopReason,reason);assert.equal(canonicalJson(partial.host),canonicalJson(expected));assert.equal(checks,3);
 const restored=JSON.parse(JSON.stringify(partial.host)) as typeof host;
 const resumed=advanceNpcLeagueHostRun(restored,restored.revision,owner,target,()=>true);
 const full=advanceNpcLeagueHostRun(host,host.revision,owner,target,()=>true);
 assert.equal(canonicalJson(resumed.host),canonicalJson(full.host));assert.equal(resumed.stopReason,'TARGET_REACHED');
 assert.equal(advanceNpcLeagueHostRun(resumed.host,resumed.host.revision,owner,target,()=>{throw new Error('terminal callback');}).host,resumed.host);
 assert.throws(()=>advanceNpcLeagueHostRun(host,host.revision+1,owner,target,()=>true),/STALE/);
 assert.throws(()=>advanceNpcLeagueHostRun({...host,ownerPlayerKey:'foreign'},host.revision,owner,target,()=>true),/STALE/);
 let callbacks=0;assert.throws(()=>advanceNpcLeagueHostRun(host,host.revision,owner,target,()=>{if(++callbacks===2)throw new Error('abort');return true;}),/abort/);
 assert.equal(canonicalJson(host),before);
});

test('college NPC host starts at the actual school origin and advances only owned league state',()=>{
 const c=enrolledCollegeCareer(),before=canonicalJson(c),host=createCollegeLeagueHost(c,c.revision),school=c.previousSeasons!.find(s=>s.world.leagueKey===undefined)!;
 assert.equal(host.game.world.seasonKey,school.world.seasonKey);
 assert.equal(host.game.world.worldKey,c.world.worldKey);assert.equal(host.game.world.seed,c.world.seed);
 assert.equal(host.game.phase,'PRESEASON_SETUP');assert.deepEqual({...host.game.records.games},{});
 const started=advanceCollegeLeagueHost(c,c.revision,host,host.revision,100);
 assert.equal(started.host.game.phase,'SEASON_PROGRESS');assert.equal(started.host.revision,host.revision+1);
 assert.equal(canonicalJson(c),before);assert.equal(host.game.phase,'PRESEASON_SETUP');
 assert.throws(()=>advanceCollegeLeagueHost(c,c.revision,started.host,host.revision,100),/STALE/);
 const foreign=structuredClone(started.host);foreign.ownerPlayerKey='forged';
 assert.throws(()=>advanceCollegeLeagueHost(c,c.revision,foreign,foreign.revision,100),/STALE/);
 assert.throws(()=>createCollegeLeagueHost({...c,previousSeasons:[]},c.revision),/ORIGIN|REGISTRATION|SOURCE_CHANGED/);
});

test('college NPC host rolls a closed prior season into the college AG year',()=>{
 const c=enrolledCollegeCareer(),host=createCollegeLeagueHost(c,c.revision);
 const started=advanceCollegeLeagueHost(c,c.revision,host,host.revision,100).host;
 // Controlled review boundary; official games and postseason play are covered by their native workers.
 started.game.phase='SEASON_REVIEW';delete started.game.progress;
 const closed=closeKboClubSeason(started.game,started.revision);
 const source={...started,game:closed,revision:closed.revision};
 const next=advanceCollegeLeagueHost(c,c.revision,source,source.revision,100).host;
 assert.equal(next.game.world.seasonKey,c.world.seasonKey);
 assert.equal(next.game.phase,'PRESEASON_SETUP');
 assert.deepEqual(next.game.seasons?.map(season=>season.seasonKey),[host.game.world.seasonKey]);
 assert.deepEqual(next.game.health.closedSeasons,[host.game.world.seasonKey]);
 assert.deepEqual(next.game.records,source.game.records);
});

test('neutral host postseason target opens native playoffs and rejects a missing final game receipt',()=>{
 const c=enrolledCollegeCareer(),host=createCollegeLeagueHost(c,c.revision);
 const started=advanceCollegeLeagueHost(c,c.revision,host,host.revision,100).host;
 const seasonKey=started.game.world.seasonKey;
 const owner={worldKey:c.world.worldKey,seed:c.world.seed,seasonKey:c.world.seasonKey,playerKey:c.world.protagonistKey,difficulty:c.difficulty};
 const review={...started,game:{...started.game,phase:'SEASON_REVIEW' as const,progress:undefined,days:{...started.game.days!,days:[{day:280,evidence:'controlled-review',result:{injured:[],recovered:[]}}]}}};
 const result=advanceNpcLeagueHost(review as never,review.revision,owner,{seasonKey,stopDay:'POSTSEASON_COMPLETE'});
 assert.equal(result.stopReason,'POSTSEASON_STARTED');
 assert.equal(result.host.game.postseasonProgress?.nextWorldDay,281);
 assert.throws(()=>npcHostPostseasonEndDay(result.host),/NATIONAL_PS_END_REQUIRED/);
 const bracket=result.host.game.postseasonProgress!.postseason;
 const forged={...review,game:{...review.game,postseason:{...bracket,championKey:'winner',series:[{...bracket.series[0]!,round:'KOREAN_SERIES' as const,games:[{gameNumber:1,homeTeamKey:'winner',awayTeamKey:'runner-up',winner:'winner'}]}]}}};
 assert.throws(()=>advanceNpcLeagueHost(forged as never,forged.revision,owner,{seasonKey,stopDay:'POSTSEASON_COMPLETE'}),/NATIONAL_PS_END_CHANGED/);
});
