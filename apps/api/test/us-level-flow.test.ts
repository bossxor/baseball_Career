import test from 'node:test';
import assert from 'node:assert/strict';
import type {UsCareer} from '@playball/engine';
import {usLevelFixture} from '../../../packages/engine/test/us-level-fixture.js';
import {reviewUsLevel} from '../../../packages/engine/src/us-levels.js';
import {careerFlowScreen} from '../src/career-flow-screen.js';
import {applyEngineCommand} from '../src/engine-command.js';

function opened(level:'A'|'AAA',demote=false):UsCareer {
 let c=usLevelFixture(level,demote?48:24,demote?10000:800000);
 if(c.phaseContext.phase!=='SEASON_PROGRESS')throw Error('test fixture not playing');
 const progress=c.phaseContext;
 if(demote){
  const first=c.seasonSchedule!.leagues[level].filter(g=>g.homeTeamKey===c.protagonistOrganizationId||g.awayTeamKey===c.protagonistOrganizationId)[23]!.worldDay;
  c=reviewUsLevel(c,first,{...progress,nextWorldDay:first+1})!;
 }
 return reviewUsLevel(c,progress.nextWorldDay-1,progress)!;
}
for(const [eventId,command,level,after,title] of [
 ['E59','CONFIRM_PROMOTION','A','AA','승격'], ['E59','DEFER_PROMOTION','A','A','승격'],
 ['E60','CONFIRM_CALLUP','AAA','MLB','콜업'], ['E61','CONFIRM_DEMOTION','AAA','AA','재배치']
] as const){
 test(eventId+' web flow offers '+command+' and the save command applies the displayed choice',()=>{
  const c=opened(level,eventId==='E61'),e=c.events.at(-1)!;
  assert.equal(e.definitionId,eventId);
  const state={schemaVersion:1 as const,career:c},flow=careerFlowScreen(state);
  const action=flow.commands.find(a=>a.payload.command===command);
  assert.ok(action,'missing public play button: '+command);
  assert.match(flow.title,new RegExp(title));
  assert.equal(flow.lines.find(l=>l.label==='이동할 레벨')?.value,`${level} → ${e.definitionId==='E59'?'AA':e.definitionId==='E60'?'MLB':'AA'}`);
  if(eventId==='E61'){
   assert.ok(flow.lines.some(l=>l.label==='계약 연봉'&&l.value.startsWith('$')));
   assert.ok(flow.lines.some(l=>l.label==='사용한 마이너 옵션'));
   assert.equal(e.status,'OPEN','looking at the terms must not move the player');
  }
  assert.equal(action.payload.eventVersion,e.version);
  assert.equal(action.payload.eventKey,e.eventKey);
  assert.doesNotMatch(action.label,/[A-Z_]{4,}/);
  const stale={commandId:'stale',expectedRevision:0,type:action.type,payload:{...action.payload,eventVersion:e.version+1}};
  assert.throws(()=>applyEngineCommand(state,stale),/EVENT_VERSION/);
  const next=applyEngineCommand(state,{commandId:'owned-'+command,expectedRevision:0,type:action.type,payload:action.payload}).nextState.career as UsCareer;
  assert.equal(next.registration.level,after);
  assert.equal(next.phaseContext.phase,'SEASON_PROGRESS');
  assert.equal(next.events.at(-1)?.status,'RESOLVED');
  assert.equal(c.events.at(-1)?.status,'OPEN');
 });
}
