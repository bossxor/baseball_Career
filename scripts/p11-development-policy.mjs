import assert from 'node:assert/strict';
import {canonicalSha256 as hash} from '../packages/engine/src/canonical-seal.ts';
import {kboActiveContractSuspended} from '../packages/engine/src/kbo-service-payroll.ts';
import {previewKboTraining} from '../packages/engine/src/kbo-windows.ts';

export const CP_FOCUS=Object.freeze(['STUFF','COMMAND','COMPOSURE','VELOCITY']);
export function p11DevelopmentOption(args){
 const options=args.filter(arg=>arg.startsWith('--development='));
 assert.ok(options.length<=1,'Only one development policy is allowed');
 if(!options.length)return null;
 assert.equal(options[0],'--development=CP_FOCUS','Unknown P11 development policy');
 return 'CP_FOCUS';
}
export function p11DevelopmentSourceHash(sourceHash,development){
 return development?hash({sourceHash,development,policyVersion:1,focus:CP_FOCUS}):sourceHash;
}
/** Select existing legal commands only; no ability, seed, roster or result edits. */
export function p11DevelopmentAction(c,development){
 if(!development)return null;
 assert.equal(development,'CP_FOCUS');
 const phase=c.phaseContext,player=c.world.players[c.protagonistKey];
 assert.equal(player.kind,'PITCHER','CP_FOCUS requires a pitcher');
 if(phase.phase==='PRESEASON_SETUP'&&!c.preseasonPlan&&!c.openingRoster&&!c.events.some(e=>e.status==='OPEN')&&player.focus.some((ability,index)=>ability!==CP_FOCUS[index]))return {command:'SET_KBO_PRESEASON_FOCUS',input:{focus:[...CP_FOCUS]}};
 if(phase.phase==='EVENT_DECISION'){
  const event=c.events.find(e=>e.eventKey===phase.eventKey&&e.status==='OPEN'&&e.definitionId==='E43');
  return event?{command:'OPEN_KBO_TRAINING',input:{eventKey:event.eventKey,eventVersion:event.version,command:'OPEN_TRAINING'}}:null;
 }
 if(phase.phase!=='SEASON_PROGRESS'||phase.pendingGame||c.development.trainingUsedSeasons.includes(c.world.seasonKey)||kboActiveContractSuspended(c.world.contracts[c.protagonistKey]))return null;
 // A previously deferred E43 keeps training available; the engine preview decides the later opportunity.
 for(const ability of CP_FOCUS){
  const choice={type:'GUARANTEED',ability};
  if(previewKboTraining(c,choice).eligible)return {command:'TRAIN_KBO',input:{choice}};
 }
 return null;
}
