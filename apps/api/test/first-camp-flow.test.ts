import test from 'node:test';
import assert from 'node:assert/strict';
import {ABILITY_LABELS,abilityKeys} from '@playball/rules';
import {enteredKboCareer} from '../../../packages/engine/test/fixtures.js';
import {activeUsCareer} from '../../../packages/engine/test/us-fixtures.js';
import {confirmKboPreseasonPlan} from '../../../packages/engine/src/kbo-preseason.js';
import {confirmUsPreseasonPlan} from '../../../packages/engine/src/us-preseason.js';
import {canonicalJson} from '../../../packages/engine/src/game.js';
import {kboPlayFlow} from '../src/career-kbo-play-shell.js';
import {usFlow} from '../src/career-us-flow.js';
import {applyEngineCommand} from '../src/engine-command.js';
import type {KboCareer,UsCareer} from '@playball/engine';

for(const league of ['KBO','US'] as const)for(const kind of ['HITTER','PITCHER'] as const){
 test(league+' '+kind+' first camp exposes 15 native four-axis choices, acknowledgment and locked plan limits',()=>{
  const c=league==='KBO'?enteredKboCareer(kind):activeUsCareer(kind);
  const view=(career:typeof c)=>league==='KBO'?kboPlayFlow(career as KboCareer)!:usFlow(career as UsCareer);
  const before=canonicalJson(c),flow=view(c),focusChoices=flow.commands.filter(command=>command.payload.command==='CHOOSE_FOCUS');
  const ack=flow.commands.find(command=>command.payload.command===(league==='KBO'?'KEEP_FOCUS':'ACK_EVENT'))!;
  assert.ok(ack);assert.equal(focusChoices.length,15);
  const keys=abilityKeys(kind),expected=[];
  for(let a=0;a<keys.length;a++)for(let b=a+1;b<keys.length;b++)expected.push(keys.filter((_,index)=>index!==a&&index!==b));
  assert.deepEqual(focusChoices.map(command=>command.payload.focus),expected);
  assert.equal(new Set(flow.commands.map(command=>command.id)).size,16);
  const apply=(payload:Record<string,unknown>,career=c)=>applyEngineCommand({schemaVersion:1,career},{commandId:'first-camp',expectedRevision:0,type:ack.type,payload}).nextState.career as typeof c;
  for(const command of focusChoices){
   const focus=command.payload.focus as (keyof typeof ABILITY_LABELS)[];
   assert.equal(command.type,'CAREER_'+league+'_PLAY_RESOLVE_CAMP');
   assert.equal(command.label,focus.map(key=>ABILITY_LABELS[key]).join(' · '));
   const next=apply(command.payload);
   assert.deepEqual(next.world.players[next.protagonistKey]!.focus,focus);
   assert.deepEqual(next.world.players[next.protagonistKey]!.abilities,c.world.players[c.protagonistKey]!.abilities);
   assert.deepEqual(next.records,c.records);assert.deepEqual(next.world.rng,c.world.rng);
   assert.ok(!view(next).commands.some(choice=>choice.type===command.type));
  }
  const kept=apply(ack.payload);
  assert.deepEqual(kept.world,c.world);assert.deepEqual(kept.planHistory,c.planHistory);
  if(league==='KBO'){
   const legacy={...ack.payload};delete legacy.command;
   assert.deepEqual(apply(legacy),kept);
   assert.throws(()=>apply({...legacy,focus:keys.slice(0,4)}),/INVALID_PAYLOAD/);
  }else{const missing={...ack.payload};delete missing.command;assert.throws(()=>apply(missing),/INVALID_PAYLOAD/);}
  assert.throws(()=>apply({...ack.payload,focus:keys.slice(0,4)}),/INVALID_PAYLOAD/);
  for(const focus of [undefined,null,'invalid',[keys[0]],keys.slice(0,3),[keys[0],keys[0],keys[1],keys[2]]]){
   assert.throws(()=>apply({...focusChoices[0]!.payload,focus}));
  }
  assert.throws(()=>apply({...focusChoices[0]!.payload,world:c.world}),/INVALID_PAYLOAD/);
  assert.throws(()=>apply({...focusChoices[0]!.payload,eventVersion:(ack.payload.eventVersion as number)+1}));
  assert.throws(()=>apply({...focusChoices[0]!.payload,careerRevision:c.revision-1}));
  const locked=league==='KBO'?confirmKboPreseasonPlan(c as KboCareer,c.revision):confirmUsPreseasonPlan(c as UsCareer,c.revision);
  const lockedFlow=view(locked);
  assert.equal(lockedFlow.commands.length,1);
  assert.equal(lockedFlow.commands[0]!.payload.command,ack.payload.command);
  assert.throws(()=>apply({...focusChoices[0]!.payload,careerRevision:locked.revision},locked));
  assert.deepEqual(apply(lockedFlow.commands[0]!.payload,locked).world,locked.world);
  assert.equal(canonicalJson(c),before);
 });
}
