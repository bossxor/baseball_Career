import test from 'node:test';
import assert from 'node:assert/strict';
import type {UsCareer} from '@playball/engine';
import {usLevelFixture} from '../../../packages/engine/test/us-level-fixture.js';
import {reviewUsLevel,resolveUsLevelEvent} from '../../../packages/engine/src/us-levels.js';
import {careerFlowScreen} from '../src/career-flow-screen.js';
import {applyEngineCommand} from '../src/engine-command.js';

function blocked():UsCareer {
 const minor=usLevelFixture('AAA');
 if(minor.phaseContext.phase!=='SEASON_PROGRESS')throw Error('not playing');
 const offered=reviewUsLevel(minor,minor.phaseContext.nextWorldDay-1,minor.phaseContext)!,e=offered.events.at(-1)!;
 const c=resolveUsLevelEvent(offered,offered.revision,{eventKey:e.eventKey,eventVersion:e.version,command:'CONFIRM_CALLUP'});
 const k=c.protagonistKey,org=c.protagonistOrganizationId,start=c.season!.levelMoves!.at(-1)!.day;
 const games=c.seasonSchedule!.leagues.MLB.filter(g=>g.worldDay>start&&(g.homeTeamKey===org||g.awayTeamKey===org)).slice(0,48);
 c.world.players[k]!.abilities=Object.fromEntries(Object.keys(c.world.players[k]!.abilities).map(x=>[x,10000]));
 for(const g of games)c.records.games[g.simulationKey]={gameKey:g.simulationKey,worldDay:g.worldDay,scope:{seasonKey:c.world.seasonKey,leagueKey:'MLB',phase:'REGULAR'},teams:{[g.homeTeamKey]:{games:1,W:1,L:0,T:0,R:1,RA:0},[g.awayTeamKey]:{games:1,W:0,L:1,T:0,R:0,RA:1}},batting:{},pitching:{},batterSplits:{},pitcherSplits:{},matchups:{}};
 const progress={phase:'SEASON_PROGRESS' as const,nextWorldDay:games[47]!.worldDay+1,pendingGame:null};
 c.phaseContext=progress;c.season!.options={[k]:{used:3,seasons:['2000','2001','2002'],minorGames:0}};
 const first=reviewUsLevel(c,games[23]!.worldDay,{...progress,nextWorldDay:games[23]!.worldDay+1})!;
 return reviewUsLevel(first,progress.nextWorldDay-1,progress)!;
}

for(const choice of ['STAY','FA'] as const)test('an exhausted option review offers a server-bound '+choice+' decision without skipping the player',()=>{
 const c=blocked(),r=c.season!.levelReviews!.at(-1)!,state={schemaVersion:1 as const,career:c},f=careerFlowScreen(state);
 assert.equal(r.reason,'MINOR_CONSENT_REQUIRED');assert.equal(f.commands.length,2);
 for(const [type,payload] of [['ADVANCE',{maxDays:1}],['ADVANCE_SPAN',{span:'MONTH'}]] as const)
  assert.throws(()=>applyEngineCommand(state,{commandId:'cannot-skip',expectedRevision:0,type:'CAREER_US_PLAY_'+type,payload:{...payload,careerRevision:c.revision}}),/US_OPTION_DECISION_REQUIRED/);
 const action=f.commands.find(a=>a.payload.choice===choice);assert.ok(action);assert.equal(action.payload.reviewKey,r.receiptKey);
 const apply=(p:Record<string,unknown>)=>applyEngineCommand(state,{commandId:'option-'+choice,expectedRevision:0,type:action.type,payload:p}).nextState.career as UsCareer;
 assert.throws(()=>apply({...action.payload,reviewKey:'old'}),/OPTION_REVIEW_CHANGED/);
 assert.throws(()=>apply({...action.payload,choice:'DECLINE'}),/INVALID_PAYLOAD/);
 assert.throws(()=>apply({...action.payload,careerRevision:c.revision-1}),/REVISION/);
 const after=apply(action.payload);assert.equal(c.season!.options![c.protagonistKey]!.consent,undefined);
 assert.equal(after.season!.options![c.protagonistKey]!.consent,choice);
 assert.equal(after.season!.levelReviews!.length,c.season!.levelReviews!.length);
 assert.deepEqual(after.contract,c.contract);assert.equal(after.registration.level,'MLB');assert.deepEqual(after.income,c.income);
 const next=careerFlowScreen({schemaVersion:1,career:after});
 if(choice==='STAY'){const move=next.commands.find(a=>a.payload.command==='CONFIRM_DEMOTION');assert.ok(move);assert.equal(after.events.at(-1)?.definitionId,'E61');
  const moved=applyEngineCommand({schemaVersion:1,career:after},{commandId:'demote',expectedRevision:0,type:move.type,payload:move.payload}).nextState.career as UsCareer;
  assert.equal(moved.registration.level,'AAA');assert.equal(moved.season!.options![moved.protagonistKey]!.used,3);
 }else{assert.equal(after.phaseContext.phase,'SEASON_PROGRESS');assert.equal(after.season!.levelReviews!.at(-1)?.reason,'OPTION_FA_ELECTED');assert.ok(next.lines.some(l=>l.value.includes('FA')));assert.ok(next.commands.some(a=>a.type==='CAREER_US_PLAY_ADVANCE'));}
});

test('a full protected roster explains the held call-up without offering a nonexistent move',()=>{
 const c=usLevelFixture('AAA'),phase=c.phaseContext;if(phase.phase!=='SEASON_PROGRESS')throw Error('not playing');
 const org=c.world.organizations.find(o=>o.id===c.protagonistOrganizationId)!;
 c.season!.protectedRoster={[org.id]:[...org.levels.MLB,...org.levels.A.slice(0,14)]};
 const held=reviewUsLevel(c,phase.nextWorldDay-1,phase)!;
 const f=careerFlowScreen({schemaVersion:1,career:held});assert.ok(f.lines.some(l=>l.value.includes('40인')));assert.ok(!f.commands.some(a=>a.payload.command==='CONFIRM_CALLUP'));
});

test('a past unhandled option review in an older save cannot move the league clock backwards',()=>{
 const c=blocked();if(c.phaseContext.phase!=='SEASON_PROGRESS')throw Error('not playing');
 c.phaseContext.nextWorldDay++;
 const before=c.phaseContext.nextWorldDay,key=c.season!.levelReviews!.at(-1)!.receiptKey,state={schemaVersion:1 as const,career:c};
 const f=careerFlowScreen(state);assert.ok(!f.commands.some(a=>a.type==='CAREER_US_PLAY_OPTION_CHOICE'));
 assert.throws(()=>applyEngineCommand(state,{commandId:'expired',expectedRevision:0,type:'CAREER_US_PLAY_OPTION_CHOICE',payload:{careerRevision:c.revision,reviewKey:key,choice:'STAY'}}),/OPTION_REVIEW_CHANGED/);
 assert.equal(c.phaseContext.nextWorldDay,before);
});
