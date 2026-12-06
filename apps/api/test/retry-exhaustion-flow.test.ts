import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalSeal} from '@playball/engine';
import {retryNoOfferPrefix,runRetryExhaustionScenario} from '../../../packages/engine/test/retry-completion-scenario.js';
import {openKboUncontractedRetry,reviewKboUncontractedRoutes,requestKboRetryRetirement} from '../../../packages/engine/src/career-pro-retry.js';
import {careerFlowScreen} from '../src/career-flow-screen.js';
import {applyCareerRetry} from '../src/career-retry-shell.js';

test('retry Flow confirms its owned E35 exhaustion and E36 voluntary retirement',()=>{
 const scenario=runRetryExhaustionScenario();
 const exhausted=scenario.commands.find(command=>command.command==='OPEN_RETRY_EXHAUSTION')!.output;
 let voluntary=retryNoOfferPrefix();
 voluntary=openKboUncontractedRetry(voluntary,voluntary.revision);
 voluntary=reviewKboUncontractedRoutes(voluntary,voluntary.revision,1);
 voluntary=requestKboRetryRetirement(voluntary,voluntary.revision);
 for(const [career,definitionId] of [[exhausted,'E35'],[voluntary,'E36']] as const){
  const before=canonicalSeal(career),state={schemaVersion:1,career};
  const screen=careerFlowScreen(state),action=screen.commands[0]!;
  assert.equal(screen.commands.length,1);
  assert.equal(action.type,'CAREER_RETRY_CONFIRM_RETIRE');
  assert.ok(action.confirm);
  const event=career.events.find(row=>row.eventKey===career.retryPro!.eventKey)!;
  assert.equal(event.definitionId,definitionId);
  assert.equal(action.payload.eventKey,event.eventKey);
  assert.equal(action.payload.eventVersion,event.version);
  const command={commandId:'retire-'+definitionId,expectedRevision:0,type:action.type,payload:action.payload};
  assert.throws(()=>applyCareerRetry(state,{...command,payload:{...action.payload,eventVersion:event.version+1}}),/EVENT_VERSION/);
  const result=applyCareerRetry(state,command);
  assert.equal(result.phase,'ARCHIVED');
  assert.equal(canonicalSeal(career),before);
  if(definitionId==='E35')assert.deepEqual(result.nextState.career,scenario.finalState);
  const wrongOwner=structuredClone(career);wrongOwner.retryPro!.eventKey='wrong-owner';
  assert.equal(careerFlowScreen({schemaVersion:1,career:wrongOwner}).commands.length,0);
 }
});
