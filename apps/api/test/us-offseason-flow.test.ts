import test from 'node:test';
import assert from 'node:assert/strict';
import type {UsCareer} from '@playball/engine';
import {usPostseasonClosedFixture,finishedUsCareerFixture} from '../../../packages/engine/test/us-finished-fixture.js';
import {careerFlowScreen} from '../src/career-flow-screen.js';
import {applyEngineCommand} from '../src/engine-command.js';

const state=(career:UsCareer)=>({schemaVersion:1 as const,career});
const commit=(career:UsCareer,type:string,payload:Record<string,unknown>={})=>applyEngineCommand(state(career),{commandId:'owned-test',expectedRevision:0,type,payload:{careerRevision:career.revision,...payload}}).nextState.career as UsCareer;

test('the first US offseason reaches next season through served commands; growth never silently skips unused training',()=>{
 const original=usPostseasonClosedFixture(),first=careerFlowScreen(state(original));
 const skip=first.commands.find(a=>a.payload.choice&&(a.payload.choice as {type:string}).type==='SKIP');
 assert.ok(skip);assert.ok(!first.commands.some(a=>a.type==='CAREER_US_PLAY_SETTLE_GROWTH'));
 const c=commit(original,skip.type,skip.payload),f=careerFlowScreen(state(c));
 const settle=f.commands.find(a=>a.type==='CAREER_US_PLAY_SETTLE_GROWTH');assert.ok(settle,'settle growth button must be available after the postseason and training');
 assert.throws(()=>commit(original,settle.type),/GROWTH_NOT_READY|TRAINING_DECISION_REQUIRED/);
 assert.throws(()=>commit(c,settle.type,{careerRevision:c.revision-1}),/REVISION/);
 const notClosed={...c};delete notClosed.postseason;
 assert.ok(!careerFlowScreen(state(notClosed)).commands.some(a=>a.type===settle.type));assert.throws(()=>commit(notClosed,settle.type),/GROWTH_NOT_READY/);
 const grown=commit(c,settle.type,settle.payload);assert.ok(grown.seasonGrowth.finalized&&grown.season?.growthFinalized);assert.ok(!c.season?.growthFinalized);
 assert.deepEqual(grown.income,c.income);assert.equal(Object.keys(grown.records.games).length,Object.keys(c.records.games).length);
 const next=careerFlowScreen(state(grown)),advance=next.commands.find(a=>a.type==='CAREER_US_PLAY_NEXT_MINOR_YEAR');assert.ok(advance);
 const year=commit(grown,advance.type,advance.payload);assert.equal(year.phaseContext.phase,'PRESEASON_SETUP');assert.equal(Number(year.world.seasonKey),Number(grown.world.seasonKey)+1);
});

test('a settled 45-year-old US career can archive through the web; younger players cannot use the age route',()=>{
 const young=finishedUsCareerFixture();
 const c={...young,world:{...young.world,players:{...young.world.players,[young.protagonistKey]:{...young.world.players[young.protagonistKey]!,age:45}}},military:{...young.military,status:'NOT_APPLICABLE' as const}};
 const f=careerFlowScreen(state(c)),action=f.commands.find(a=>a.type==='CAREER_PRO_RETIRE_MAX_AGE');assert.ok(action,'maximum age must not end on an empty screen');assert.ok(action.confirm);
 assert.ok(!careerFlowScreen(state(young)).commands.some(a=>a.type===action.type));
 assert.throws(()=>commit(young,action.type),/RETIREMENT_NOT_AVAILABLE/);
 const archived=commit(c,action.type,action.payload);assert.equal(archived.phaseContext.phase,'ARCHIVED');assert.equal(archived.retirement?.reason,'MAX_AGE');
 assert.deepEqual(archived.income,c.income);assert.equal(archived.records,c.records);assert.equal(c.retirement,undefined);
});
