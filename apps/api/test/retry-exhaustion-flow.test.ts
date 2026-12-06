import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalSeal,createWorldEvent,eventDefinition} from '@playball/engine';
import {retryNoOfferPrefix,runRetryExhaustionScenario} from '../../../packages/engine/test/retry-completion-scenario.js';
import {openKboUncontractedRetry,reviewKboUncontractedRoutes,requestKboRetryRetirement,settleKboRetryPreparation,kboRetryRoutesView,acceptKboRetryOffer} from '../../../packages/engine/src/career-pro-retry.js';
import {careerFlowScreen,kboCareerHome} from '../src/career-flow-screen.js';
import {applyCareerRetry} from '../src/career-retry-shell.js';
import {applyEngineCommand} from '../src/engine-command.js';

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

test('accepted retry contract resumes public KBO preseason commands and keeps pro retirement routing',()=>{
 const scenario=runRetryExhaustionScenario(),settlement=scenario.commands.findIndex(command=>command.command==='SETTLE_PREPARATION');
 // Same native final preparation games; the controlled age44 NPC cohort frees its real budget on rollover.
 let career=structuredClone(scenario.commands[settlement-1]!.output),positive=retryNoOfferPrefix(true,true);
 positive=openKboUncontractedRetry(positive,positive.revision);
 career.world=positive.world;career.retryPro!.origin=positive.retryPro!.origin;career.retryPro!.marketWorld=positive.retryPro!.marketWorld;
 career=settleKboRetryPreparation(career,career.revision,true);
 const market=kboRetryRoutesView(career);
 assert.ok(market.offers.length);
 career=acceptKboRetryOffer(career,career.revision,{routePreviewId:market.routePreviewId,offerKey:market.offers[0]!.offerKey});
 const receipt=career.retryPro!.receiptKey,before=canonicalSeal(career);
 let state={schemaVersion:1,career};
 assert.equal(kboCareerHome('retry',state).stage.phaseLabel,'프로');
 for(const type of ['CONFIRM_PRESEASON','CONFIRM_ROSTER','CONFIRM_SCHEDULE','START']){
  const action=careerFlowScreen(state).commands.find(command=>command.type==='CAREER_KBO_PLAY_'+type)!;
  assert.ok(action,type);
  const result=applyEngineCommand(state,{commandId:type,expectedRevision:0,type:action.type,payload:action.payload});
  state={schemaVersion:1,career:result.nextState.career as typeof career};
 }
 assert.equal(state.career.phaseContext.phase,'SEASON_PROGRESS');
 assert.equal(state.career.retryPro!.status,'ACCEPTED');
 assert.equal(state.career.retryPro!.receiptKey,receipt);
 assert.equal(canonicalSeal(career),before);
 assert.ok(careerFlowScreen(state).commands.some(command=>command.type==='CAREER_KBO_PLAY_ADVANCE_SPAN'));
 // Routing-only phase probe keeps the accepted receipt and uses an owned E36 event.
 const probe=structuredClone(state.career),definition=eventDefinition('E36');
 const event=createWorldEvent({definitionId:'E36',worldKey:probe.world.worldKey,seasonKey:probe.world.seasonKey,evidence:{version:1,type:definition.evidenceDomain,fields:{playerSimulationKey:probe.protagonistKey,retirementTaskOrReceiptId:'controlled-retirement-routing'}},resume:{worldKey:probe.world.worldKey,seasonKey:probe.world.seasonKey,phase:'SEASON_REVIEW',competitionKey:null,registrationKey:probe.protagonistClubId,sourceRevision:probe.revision},sourceSequence:probe.events.length+1,worldDay:0});
 probe.events=[...probe.events,event];probe.phaseContext={phase:'RETIRE_CONFIRM',eventKey:event.eventKey};
 const commands=careerFlowScreen({schemaVersion:1,career:probe}).commands;
 assert.deepEqual(commands.map(command=>command.type),['CAREER_PRO_RETIRE_RESOLVE','CAREER_PRO_RETIRE_RESOLVE']);
 assert.deepEqual(commands.map(command=>command.payload.command),['CONFIRM_RETIRE','CANCEL_RETIRE']);
});
