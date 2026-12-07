import assert from 'node:assert/strict';
import test from 'node:test';
import {enteredKboCareer} from '../packages/engine/test/fixtures.ts';
import {canonicalSha256 as hash} from '../packages/engine/src/canonical-seal.ts';
import {confirmKboPreseasonPlan,setKboPreseasonFocus} from '../packages/engine/src/kbo-preseason.ts';
import {confirmKboOpeningRoster} from '../packages/engine/src/kbo-opening-roster.ts';
import {confirmKboSeasonSchedule} from '../packages/engine/src/kbo-schedule.ts';
import {startKboRegularSeason} from '../packages/engine/src/kbo-progress.ts';
import {protagonistLeague,raiseKboWindowEvent,resolveKboWindowEvent,trainKboCareer} from '../packages/engine/src/kbo-windows.ts';
import {CP_FOCUS,p11DevelopmentOption,p11DevelopmentSourceHash,p11DevelopmentAction} from './p11-development-policy.mjs';

test('P11 development is opt-in and seals policy and implementation separately from the default checkpoint',()=>{
 assert.equal(p11DevelopmentOption([]),null);
 assert.equal(p11DevelopmentOption(['--development=CP_FOCUS']),'CP_FOCUS');
 assert.throws(()=>p11DevelopmentOption(['--development=FAST']));
 assert.throws(()=>p11DevelopmentOption(['--development=CP_FOCUS','--development=CP_FOCUS']));
 assert.equal(p11DevelopmentSourceHash('baseline',null),'baseline');
 const pilot=p11DevelopmentSourceHash('baseline','CP_FOCUS');
 assert.notEqual(pilot,'baseline');
 assert.notEqual(pilot,p11DevelopmentSourceHash('changed-runtime-manifest','CP_FOCUS'));
 assert.equal(pilot,p11DevelopmentSourceHash('baseline','CP_FOCUS'));
});

test('CP pilot chooses PRE focus and one eligible guaranteed training through existing E43 owners',()=>{
 let c=enteredKboCareer('PITCHER'),before=hash(c);
 assert.equal(p11DevelopmentAction(c,null),null);
 const focus=p11DevelopmentAction(c,'CP_FOCUS');
 if(c.world.players[c.protagonistKey].focus.join(',')!==CP_FOCUS.join(','))assert.deepEqual(focus,{command:'SET_KBO_PRESEASON_FOCUS',input:{focus:[...CP_FOCUS]}});
 assert.equal(hash(c),before);
 if(focus)c=setKboPreseasonFocus(c,c.revision,focus.input.focus);
 assert.deepEqual(c.world.players[c.protagonistKey].focus,[...CP_FOCUS]);
 c=confirmKboPreseasonPlan(c,c.revision);
 assert.equal(p11DevelopmentAction(c,'CP_FOCUS'),null);
 c=confirmKboOpeningRoster(c,c.revision);c=confirmKboSeasonSchedule(c,c.revision);c=startKboRegularSeason(c,c.revision);
 // This source fixture starts capped; controlled spare potential isolates training policy, never native evidence.
 for(const ability of CP_FOCUS)c.world.players[c.protagonistKey].potential[ability]=1_000_000;
 assert.equal(p11DevelopmentAction(c,'CP_FOCUS'),null);
 const league=protagonistLeague(c),games=c.competitionSchedule.leagues[league].filter(game=>game.homeTeamKey===c.protagonistClubId||game.awayTeamKey===c.protagonistClubId);
 // Controlled contributions isolate policy eligibility; no season simulation is claimed.
 for(const game of games.slice(0,48))c.records.games[game.simulationKey]={gameKey:game.simulationKey,worldDay:game.worldDay,scope:{seasonKey:c.world.seasonKey,leagueKey:league,phase:'REGULAR'},teams:{[c.protagonistClubId]:{games:1,W:1,L:0,T:0,R:1,RA:0}},batting:{},pitching:{},batterSplits:{},pitcherSplits:{},matchups:{}};
 const day=games[47].worldDay;c.phaseContext.nextWorldDay=day+1;
 const pending=raiseKboWindowEvent(c,day,c.phaseContext),open=p11DevelopmentAction(pending,'CP_FOCUS');
 assert.equal(open.command,'OPEN_KBO_TRAINING');
 c=resolveKboWindowEvent(pending,pending.revision,open.input).career;
 before=hash(c);
 const choice=p11DevelopmentAction(c,'CP_FOCUS');
 assert.equal(choice.command,'TRAIN_KBO');assert.equal(choice.input.choice.type,'GUARANTEED');
 assert.equal(choice.input.choice.ability,'STUFF');
 assert.equal(hash(c),before);
 const trained=trainKboCareer(c,c.revision,choice.input.choice);
 assert.equal(p11DevelopmentAction(trained,'CP_FOCUS'),null);
 const capped=structuredClone(c),player=capped.world.players[capped.protagonistKey];
 player.potential.STUFF=player.abilities.STUFF;
 const next=p11DevelopmentAction(capped,'CP_FOCUS');
 assert.equal(next.input.choice.ability,'COMMAND');
 const injured=structuredClone(c);injured.health.injuries[injured.protagonistKey]={};
 assert.equal(p11DevelopmentAction(injured,'CP_FOCUS'),null);
 const midGame=structuredClone(c);midGame.phaseContext.pendingGame={};
 assert.equal(p11DevelopmentAction(midGame,'CP_FOCUS'),null);
 const deferred=structuredClone(c);deferred.events=deferred.events.map(event=>event.definitionId==='E43'?{...event,resolution:{...event.resolution,command:'DEFER_TRAINING'}}:event);
 assert.deepEqual(p11DevelopmentAction(deferred,'CP_FOCUS'),choice);
});
