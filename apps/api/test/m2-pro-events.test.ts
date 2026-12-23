import { storedSave } from './stored-save.js';
import {confirmKboPreseasonPlan} from '../../../packages/engine/src/kbo-preseason.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {enteredKboCareer} from '../../../packages/engine/test/fixtures.js';
import {activeUsCareer} from '../../../packages/engine/test/us-fixtures.js';
import {careerRepertoireEventsView,resolveCareerRepertoireEvent,refreshCareerRepertoireEvents} from '../../../packages/engine/src/repertoire-events.js';
import {canonicalJson} from '../../../packages/engine/src/game.js';
import {eq} from 'drizzle-orm';
import {createTestDb,seedAllowedSubject,seedSave,gameSaves} from '@playball/db';
import {createApp} from '../src/app.js';
import {json} from './json.js';
import {applyEngineCommand} from '../src/engine-command.js';
import {refreshProCareerResultEvents} from '../../../packages/engine/src/pro-career-results.js';
import {proCareerAdviceView,refreshProCareerAdvice} from '../../../packages/engine/src/pro-career-advice.js';
import {refreshProCareerAwards} from '../../../packages/engine/src/pro-career-awards.js';
import {createWorldEvent,eventDefinition,resolveEventChoice,completeEventDomain} from '../../../packages/engine/src/events.js';
import {createStreams} from '../../../packages/engine/src/rng.js';
import {emptyBatting,emptyPitching} from '../../../packages/engine/src/stats.js';
import {kboPlayFlow} from '../src/career-kbo-play-shell.js';
import {usFlow} from '../src/career-us-flow.js';
import {ABILITY_LABELS,abilityKeys} from '@playball/rules';
import type {KboCareer,UsCareer} from '@playball/engine';

// Controlled registration/contribution/medical prefix; real native choice writers below.
function controlled(days:number,kind:Parameters<typeof enteredKboCareer>[0]='HITTER'){
 const c=enteredKboCareer(kind),club=c.world.clubs.find(x=>x.id===c.protagonistClubId)!;c.registration.firstTeam=true;if(!club.firstTeam.includes(c.protagonistKey))club.firstTeam.push(c.protagonistKey);
 c.records={revision:days,games:{}};c.health.games=[];
 for(let day=1;day<=days;day++){const key='api-pro-'+day;c.records.games[key]={gameKey:key,worldDay:day,scope:{seasonKey:c.world.seasonKey,leagueKey:'KBO',phase:'REGULAR'},teams:{[club.id]:{games:1,W:1,L:0,T:0,R:1,RA:0}},batting:{},pitching:{},batterSplits:{},pitcherSplits:{},matchups:{}};c.health.games=[...c.health.games,{evidence:{gameKey:key,teamKey:'KBO:'+club.id,seasonKey:c.world.seasonKey,day,roster:[c.protagonistKey],appearances:[]},result:{injured:[],recovered:[]}}];}
 c.phaseContext={phase:'SEASON_PROGRESS',nextWorldDay:days+1,pendingGame:null};return c;
}
function medical(){
 const c=controlled(1),key=c.protagonistKey;c.health.games[0]!.result.injured.push(key);c.health.injuries[key]={severity:'MILD',remainingTeamGames:3,diagnosedGameKey:'api-pro-1',seasonKey:c.world.seasonKey};
 const diagnosed=refreshProCareerResultEvents(c),next=controlled(2);next.proResults=diagnosed.proResults!;next.health.games[0]!.result.injured.push(key);next.health.games[1]!.result.recovered.push(key);return refreshProCareerResultEvents(next);
}
const dispatch=(c:KboCareer,domain:string,event:{eventKey:string;version:number},command:string,extra:Record<string,unknown>={})=>applyEngineCommand({schemaVersion:1,career:c},{commandId:domain+c.revision,expectedRevision:0,type:'CAREER_PRO_EVENT_'+domain,payload:{careerRevision:c.revision,eventKey:event.eventKey,eventVersion:event.version,command,...extra}});

test('KBO E10 normal flow exposes native first-callup review and acknowledgment without private review facts',()=>{
 const c=controlled(24),key=c.protagonistKey,make=(id:string,day:number,milestoneKey:string)=>createWorldEvent({definitionId:id,worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,
  evidence:{version:1,type:eventDefinition(id).evidenceDomain,fields:{playerSimulationKey:key,milestoneKey}},
  resume:{worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,phase:'SEASON_PROGRESS',competitionKey:'KBO',registrationKey:c.protagonistClubId,sourceRevision:c.revision},sourceSequence:1,worldDay:day});
 const callup=make('E09',1,'controlled-first-callup'),context={worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,worldDay:1,eligibleCommands:['ACCEPT_CALLUP','DEFER_CALLUP']};
 const selected=resolveEventChoice(callup,callup.version,'ACCEPT_CALLUP',null,context);assert.ok(selected.domain);
 c.events=[...c.events,completeEventDomain(callup,selected.domain,'controlled-callup-receipt',context)];
 const e=make('E10',24,JSON.stringify(['first-callup-coaching-review',callup.eventKey]));
 c.advice={schemaVersion:1,worldKey:c.world.worldKey,playerKey:key,rng:createStreams(c.world.seed,'api-e10-control').event,checkpoints:[],notices:[e],positionPlans:[],positionFits:null,roleReviews:[],restRequests:[]};
 const before=canonicalJson(c),flow=kboPlayFlow(c)!,choices=flow.commands.filter(command=>command.type==='CAREER_PRO_EVENT_ADVICE');
 assert.deepEqual(choices.map(command=>command.payload.command),['REQUEST_ROLE_REVIEW','ACK_EVENT']);
 assert.ok(flow.commands.some(command=>command.id==='adv-season'));
 assert.doesNotMatch(JSON.stringify(flow),/competitors|candidateScore|appearanceGuaranteed|"rng"|"seed"|potential/);
 for(const command of choices){
  const next=applyEngineCommand({schemaVersion:1,career:c},{commandId:command.id,expectedRevision:0,type:command.type,payload:command.payload}).nextState.career as KboCareer;
  assert.equal(next.advice!.notices[0]!.status,'RESOLVED');assert.deepEqual(next.world,c.world);assert.deepEqual(next.records,c.records);
  const nextFlow=kboPlayFlow(next)!,display=nextFlow.lines.find(row=>row.label==='첫 콜업 역할 평가');
  if(command.payload.command==='REQUEST_ROLE_REVIEW'){
   assert.equal(next.advice!.usageReviews!.length,1);assert.equal(next.advice!.usageReviews![0]!.appearanceGuaranteed,false);
   const review=next.advice!.usageReviews![0]!;assert.ok(review.rank>=1);
   assert.equal(display?.value,`같은 포지션 ${review.competitors.length}명 중 ${review.rank}위`);
  }else{assert.equal(next.advice!.usageReviews?.length??0,0);assert.equal(display,undefined);}
  assert.doesNotMatch(JSON.stringify(nextFlow),/competitors|candidateScore|"rng"|"seed"|potential/);
  assert.ok(!nextFlow.commands.some(row=>row.payload.command==='REQUEST_ROLE_REVIEW'));
 }
 const ineligible=structuredClone(c);ineligible.events=ineligible.events.filter(row=>row.definitionId!=='E09');
 assert.deepEqual(kboPlayFlow(ineligible)!.commands.filter(command=>command.type==='CAREER_PRO_EVENT_ADVICE').map(command=>command.payload.command),['ACK_EVENT']);
 if(c.phaseContext.phase!=='SEASON_PROGRESS')throw new Error('fixture phase');
 const pending={...c,phaseContext:{...c.phaseContext,pendingGame:{} as NonNullable<typeof c.phaseContext.pendingGame>}};
 assert.ok(!kboPlayFlow(pending)!.commands.some(command=>command.type==='CAREER_PRO_EVENT_ADVICE'));
 assert.equal(canonicalJson(c),before);
});

test('controlled E12 uses the actual position-training domain writer; unrelated payload is rejected',()=>{
 const c=controlled(24),definition=eventDefinition('E12'),e=createWorldEvent({definitionId:'E12',worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,evidence:{version:1,type:definition.evidenceDomain,fields:{playerSimulationKey:c.protagonistKey,worldSeasonId:c.world.seasonKey,adviceWindowId:'api-window'}},resume:{worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,phase:'SEASON_PROGRESS',competitionKey:'KBO',registrationKey:c.protagonistClubId,sourceRevision:c.revision},sourceSequence:1,worldDay:24});
 c.advice={schemaVersion:1,worldKey:c.world.worldKey,playerKey:c.protagonistKey,rng:createStreams(c.world.seed,'api-advice-control').event,checkpoints:[],notices:[e],positionPlans:[],positionFits:null,roleReviews:[],restRequests:[]};
 const targetPosition=proCareerAdviceView(c).targetPositions[0]!,before=canonicalJson(c),next=dispatch(c,'ADVICE',e,'START_POSITION_PLAN',{targetPosition}).nextState.career as KboCareer;
 assert.equal(next.advice!.positionPlans[0]!.status,'TRAINING');assert.equal(next.advice!.positionPlans[0]!.targetPosition,targetPosition);assert.deepEqual(next.world.players,c.world.players);assert.deepEqual(next.records,c.records);assert.equal(canonicalJson(c),before);
 assert.throws(()=>dispatch(c,'ADVICE',e,'START_POSITION_PLAN',{targetPosition,focus:[]}),/INVALID_PAYLOAD/);
 const fluid=kboPlayFlow(c)!,options=fluid.commands.filter(row=>row.type==='CAREER_PRO_EVENT_ADVICE');
 assert.deepEqual(options.filter(row=>row.payload.command==='START_POSITION_PLAN').map(row=>row.payload.targetPosition),proCareerAdviceView(c).targetPositions);
 const keep=options.find(row=>row.payload.command==='ACK_EVENT')!;
 const kept=applyEngineCommand({schemaVersion:1,career:c},{commandId:keep.id,expectedRevision:0,type:keep.type,payload:keep.payload}).nextState.career as KboCareer;
 assert.equal(kept.advice!.positionPlans.length,0);
 const pick=options.find(row=>row.payload.targetPosition===targetPosition)!;
 const started=applyEngineCommand({schemaVersion:1,career:c},{commandId:pick.id,expectedRevision:0,type:pick.type,payload:pick.payload}).nextState.career as KboCareer;
 assert.deepEqual(started,next);
 assert.ok(kboPlayFlow(started)!.lines.some(row=>row.label==='포지션 훈련'&&row.value.includes('0/24')));
 assert.ok(started.advice);
 const progress=refreshProCareerAdvice({...controlled(47),advice:started.advice,revision:started.revision},47);
 assert.ok(kboPlayFlow(progress)!.lines.some(row=>row.label==='포지션 훈련'&&row.value.includes('23/24')));
 assert.ok(progress.advice);
 const ready=refreshProCareerAdvice({...controlled(48),advice:progress.advice,revision:progress.revision},48);
 const plan=ready.advice!.positionPlans[0]!;
 assert.equal(plan.games.length,24);
 assert.deepEqual(plan.games.map(game=>game.worldDay),Array.from({length:24},(_,index)=>index+25));
 const completion=kboPlayFlow(ready)!.commands.filter(row=>['CONFIRM_POSITION','CANCEL_POSITION_PLAN'].includes(String(row.payload.command)));
 assert.deepEqual(completion.map(row=>row.payload.command),['CONFIRM_POSITION','CANCEL_POSITION_PLAN']);
 for(const row of completion){
  assert.equal(row.payload.planVersion,plan.version);
  const apply=(payload:Record<string,unknown>)=>applyEngineCommand({schemaVersion:1,career:ready},{commandId:row.id,expectedRevision:0,type:row.type,payload}).nextState.career as KboCareer;
  assert.throws(()=>apply({...row.payload,planVersion:plan.version-1}),/POSITION_PLAN_VERSION_CHANGED/);
  const resolved=apply(row.payload),confirm=row.payload.command==='CONFIRM_POSITION';
  assert.equal(resolved.world.players[c.protagonistKey]!.position,confirm?targetPosition:c.world.players[c.protagonistKey]!.position);
  assert.equal(resolved.advice!.positionPlans[0]!.status,confirm?'CONFIRMED':'CANCELLED');
  assert.deepEqual(resolved.records,ready.records);
  assert.ok(!kboPlayFlow(resolved)!.commands.some(option=>option.id===row.id));
 }
 const injured=structuredClone(ready);
 injured.health.injuries[c.protagonistKey]={severity:'MILD',remainingTeamGames:3,diagnosedGameKey:'api-pro-48',seasonKey:c.world.seasonKey};
 const injuryOptions=kboPlayFlow(injured)!.commands;
 assert.ok(!injuryOptions.some(row=>row.payload.command==='CONFIRM_POSITION'));
 assert.ok(injuryOptions.some(row=>row.payload.command==='CANCEL_POSITION_PLAN'));
});

test('KBO and US E19 flows submit a rest request or keep the rotation through the owned command',()=>{
 const flow=(c:KboCareer|UsCareer)=>'protagonistOrganizationId' in c?usFlow(c):kboPlayFlow(c)!;
 for(const c of [controlled(2,'PITCHER'),activeUsCareer('PITCHER')]){
  const key=c.protagonistKey,isUs='protagonistOrganizationId' in c,team=isUs?c.protagonistOrganizationId:c.protagonistClubId;
  const league=isUs?c.registration.level:'KBO',seasonKey=c.world.seasonKey;
  c.world.players[key]!.position='SP';
  c.phaseContext={phase:'SEASON_PROGRESS',nextWorldDay:3,pendingGame:null};
  c.records={revision:2,games:{}};
  c.health.games=[];
  for(const day of [1,2]){
   const gameKey='api-rest-'+day,split={BF:0,outs:0,AB:0,H:0,TB:0,HR:0,BB:0,HBP:0,K:0};
   c.records.games[gameKey]={gameKey,worldDay:day,scope:{seasonKey,leagueKey:league,phase:'REGULAR'},
    teams:{[team]:{games:1,W:0,L:1,T:0,R:0,RA:5}},batting:{},
    pitching:{[key]:{...emptyPitching(),games:1,starts:1,starterOuts:15,loadedBF:0,W:0,L:1,SV:0,HLD:0,BS:0,shutouts:0,BF:20,outs:15,R:5,ER:5}},
    batterSplits:{},pitcherSplits:{[key]:{L:split,R:{...split,BF:20,AB:20,outs:15}}},matchups:{}};
   c.health.games=[...c.health.games,{evidence:{gameKey,teamKey:league+':'+team,seasonKey,day,roster:[key],appearances:[]},result:{injured:[],recovered:[]}}];
  }
  const event=createWorldEvent({definitionId:'E19',worldKey:c.world.worldKey,seasonKey,
   evidence:{version:1,type:eventDefinition('E19').evidenceDomain,fields:{playerSimulationKey:key,worldSeasonId:seasonKey,adviceWindowId:'api-rest-window'}},
   resume:{worldKey:c.world.worldKey,seasonKey,phase:'SEASON_PROGRESS',competitionKey:league,registrationKey:team,sourceRevision:c.revision},
   sourceSequence:1,worldDay:2});
  c.advice={schemaVersion:1,worldKey:c.world.worldKey,playerKey:key,rng:createStreams(c.world.seed,'api-rest').event,
   checkpoints:[],notices:[event],positionPlans:[],positionFits:null,roleReviews:[],restRequests:[]};
  const choices=(source:KboCareer|UsCareer)=>flow(source).commands.filter(row=>row.type==='CAREER_PRO_EVENT_ADVICE'&&row.payload.eventKey===event.eventKey);
  const before=canonicalJson(c);
  assert.deepEqual(choices(c).map(row=>row.payload.command),['REQUEST_REST','ACK_EVENT']);
  assert.ok(flow(c).commands.some(row=>row.id==='adv-season'));
  const ineligible=structuredClone(c);
  ineligible.world.players[key]!.position='RP';
  assert.deepEqual(choices(ineligible).map(row=>row.payload.command),['ACK_EVENT']);

  const pending=structuredClone(c);
  if('protagonistOrganizationId' in pending){
   if(pending.phaseContext.phase!=='SEASON_PROGRESS')throw new Error('fixture phase');
   pending.phaseContext.pendingGame={} as NonNullable<typeof pending.phaseContext.pendingGame>;
  }else{
   if(pending.phaseContext.phase!=='SEASON_PROGRESS')throw new Error('fixture phase');
   pending.phaseContext.pendingGame={} as NonNullable<typeof pending.phaseContext.pendingGame>;
  }
  assert.deepEqual(choices(pending),[]);

  for(const option of choices(c)){
   const result=applyEngineCommand({schemaVersion:1,career:c},{commandId:option.id,expectedRevision:0,type:option.type,payload:option.payload});
   const next=result.nextState.career as typeof c;
   assert.equal(next.advice!.notices[0]!.status,'RESOLVED');
   assert.deepEqual(next.world,c.world);
   assert.deepEqual(next.health,c.health);
   assert.deepEqual(next.records,c.records);
   assert.deepEqual(choices(next),[]);
   const restLine=flow(next).lines.find(row=>row.label==='선발 휴식');
   if(option.payload.command==='REQUEST_REST'){
    const [request]=next.advice!.restRequests;
    assert.ok(request);
    assert.equal(request.status,'PENDING');
    assert.equal(request.requestedAfterDay,2);
    assert.equal(request.skippedGameKey,null);
    assert.equal(restLine?.value,'휴식 요청 대기 중');
   }else{
    assert.deepEqual(next.advice!.restRequests,[]);
    assert.equal(restLine,undefined);
   }
  }
  assert.equal(canonicalJson(c),before);
 }
});

test('actual medical owner confirms only proven recovery; acknowledgment never heals or changes player abilities',()=>{
 const c=medical(),e=c.proResults!.notices.find(e=>e.definitionId==='E23')!,before=canonicalJson(c),next=dispatch(c,'RESULT',e,'CONFIRM_RETURN').nextState.career as KboCareer;
 assert.equal(next.proResults!.returns.length,1);assert.deepEqual(next.health,c.health);assert.deepEqual(next.world,c.world);assert.equal(canonicalJson(c),before);
 const bad=structuredClone(c);bad.health.games[1]!.result.recovered=[];assert.throws(()=>dispatch(bad,'RESULT',e,'CONFIRM_RETURN'),/RETURN_NOT_AVAILABLE/);
 assert.throws(()=>dispatch(c,'RESULT',e,'CONFIRM_RETURN',{health:{}}),/INVALID_PAYLOAD/);
});

test('native annual award notice acknowledgment preserves its receipt, statistics and money',()=>{
 let c=controlled(50);const team=c.protagonistClubId,other=c.world.clubs.find(o=>o.id!==team)!.id;
 c.proAwards={schemaVersion:1,worldKey:c.world.worldKey,playerKey:c.protagonistKey,games:{},annual:[],allStars:[],notices:[]};
 for(const row of Object.values(c.records.games)){
  row.teams[other]={games:1,W:0,L:1,T:0,R:0,RA:1};row.batting[c.protagonistKey]={...emptyBatting(),games:1,PA:4,AB:4,H:2,TB:2,twoB:0,threeB:0,fieldingGames:1,loadedHits:0,walkoffHits:0,extraHomeSuccesses:0};const split={PA:0,AB:0,H:0,TB:0,BB:0,HBP:0,K:0,HR:0,twoB:0,threeB:0,RBI:0};row.batterSplits[c.protagonistKey]={L:{...split},R:{...split,PA:4,AB:4,H:2,TB:2}};
  c.proAwards.games[row.gameKey]={gameKey:row.gameKey,scope:row.scope,worldDay:row.worldDay,appearances:{[c.protagonistKey]:{teamKey:team,position:'CF',defenseUnits:500000}}};
 }
 c.competitionSchedule={receiptKey:'controlled-award-schedule',seasonKey:c.world.seasonKey,openingRosterReceiptKey:'controlled-roster',sourceRevision:0,confirmedRevision:1,leagues:{KBO:Object.values(c.records.games).map(row=>({simulationKey:row.gameKey,worldDay:row.worldDay,round:row.worldDay,leagueKey:'KBO',seasonKey:c.world.seasonKey,awayTeamKey:other,homeTeamKey:team})),FUTURES:[]}};
 c=refreshProCareerAwards(c,50);const e=c.proAwards!.notices.find(e=>e.definitionId==='E29')!;assert.ok(e);
 const next=dispatch(c,'AWARD',e,'ACK_EVENT').nextState.career as KboCareer;assert.deepEqual(next.proAwards!.annual,c.proAwards!.annual);assert.deepEqual(next.world,c.world);assert.deepEqual(next.agents,c.agents);assert.deepEqual(next.records,c.records);assert.equal(next.proAwards!.notices.find(x=>x.eventKey===e.eventKey)!.status,'RESOLVED');
});

test('owned KBO/US E86 and E88 commands use existing learning/approach writers without caller state',()=>{
 for(const source of [enteredKboCareer('PITCHER'),activeUsCareer('PITCHER')]){
  const c=refreshCareerRepertoireEvents(source),e=c.repertoireEvents!.notices.find(e=>e.definitionId==='E86')!,before=canonicalJson(c);
  const applied=applyEngineCommand({schemaVersion:1,career:c},{commandId:'pitch',expectedRevision:0,type:'CAREER_PRO_EVENT_REPERTOIRE',payload:{careerRevision:c.revision,eventKey:e.eventKey,eventVersion:e.version,command:'SET_PITCH_TRAINING',pitchId:'P07'}}),next=applied.nextState.career as typeof c;
  assert.equal(next.world.repertoires[next.protagonistKey]!.learning!.pitchId,'P07');assert.equal(next.world.repertoires[next.protagonistKey]!.ledger.baseReservedUnits,100000);assert.equal(next.revision,c.revision+1);assert.equal(canonicalJson(c),before);assert.deepEqual(next.records,c.records);assert.deepEqual(next.agents,c.agents);
 }
 const c=refreshCareerRepertoireEvents(enteredKboCareer('HITTER')),e=c.repertoireEvents!.notices.find(e=>e.definitionId==='E88')!,payload={careerRevision:c.revision,eventKey:e.eventKey,eventVersion:e.version,command:'SET_BATTING_APPROACH',approach:'PULL'};
 const apply=(extra:Record<string,unknown>)=>applyEngineCommand({schemaVersion:1,career:c},{commandId:'approach',expectedRevision:0,type:'CAREER_PRO_EVENT_REPERTOIRE',payload:{...payload,...extra}});
 assert.throws(()=>apply({world:c.world}),/INVALID_PAYLOAD/);assert.throws(()=>apply({careerRevision:c.revision-1}),/REVISION/);assert.throws(()=>apply({approach:'UNKNOWN'}));
 const next=apply({}).nextState.career as typeof c;assert.equal(next.repertoireEvents!.approach,'PULL');assert.deepEqual(next.world,c.world);assert.deepEqual(next.records,c.records);
 assert.deepEqual(applyEngineCommand({schemaVersion:1,career:JSON.parse(JSON.stringify(c))},{commandId:'approach',expectedRevision:0,type:'CAREER_PRO_EVENT_REPERTOIRE',payload}).nextState.career,next);
});


test('prototype-named choices are rejected as domain errors instead of escaping as TypeError',()=>{
 const c=medical(),e=c.proResults!.notices[0]!;
 for(const domain of ['ADVICE','REPERTOIRE'])for(const command of ['__proto__','constructor','toString'])assert.throws(()=>dispatch(c,domain,e,command),(error:unknown)=>error instanceof Error&&!(error instanceof TypeError)&&'code'in error&&typeof error.code==='string');
});

test('PRO_EVENTS real HTTP owns the source, hides private metadata, and applies medical choice once across retries and CAS conflicts',async()=>{
 const {db,client}=await createTestDb();
 try{
  const c=medical(),e=c.proResults!.notices.find(e=>e.definitionId==='E23')!,headers={Authorization:'Bearer dev:pro-owner','Content-Type':'application/json'};Object.assign(c.proResults!,{privateToken:'never-publish'});
  await seedAllowedSubject(db,'pro-owner');await seedAllowedSubject(db,'foreign-owner');const app=createApp({db,auth:{allowDevBearer:true}}),created=await json<{saveId:string}>(await app.request('/api/game-creations',{method:'POST',headers,body:JSON.stringify({creationId:'pro-event-http',mode:'CLUB'})}));
  await db.update(gameSaves).set({state:{schemaVersion:1,career:c}}).where(eq(gameSaves.id,created.saveId));const path='/api/saves/'+created.saveId;
  const screen=await app.request(path+'/screens/PRO_EVENTS',{headers});assert.equal(screen.status,200);const body=await screen.text();assert.doesNotMatch(body,/privateToken|never-publish|potential|negotiationRng|candidateScore|receiptKey|"rng"|"seed"/);assert.match(body,/CONFIRM_RETURN/);
  const payload={careerRevision:c.revision,eventKey:e.eventKey,eventVersion:e.version,command:'CONFIRM_RETURN'},post=(id:string,extra:Record<string,unknown>={},revision=0)=>app.request(path+'/commands',{method:'POST',headers,body:JSON.stringify({commandId:id,expectedRevision:revision,type:'CAREER_PRO_EVENT_RESULT',payload:{...payload,...extra}})});
  assert.equal((await post('injected',{world:c.world})).status,400);assert.equal((await post('wrong-version',{eventVersion:e.version+1})).status,400);
  const first=await post('confirm');assert.equal(first.status,200);const receipt=await json<{revision:string}>(first);assert.deepEqual(await json(await post('confirm')),receipt);assert.equal((await post('conflict')).status,409);
  const [row]=await storedSave(db, created.saveId),next=(row!.state as {career:KboCareer}).career;assert.equal(next.proResults!.returns.length,1);assert.deepEqual(next.health,c.health);assert.deepEqual(next.world,c.world);
  const reread=await app.request(path+'/screens/PRO_EVENTS',{headers});assert.equal(reread.status,200);const fresh=await json<{results:{notices:{eventKey:string}[]}}>(reread);assert.ok(!fresh.results.notices.some(n=>n.eventKey===e.eventKey));
  assert.equal((await app.request(path+'/screens/PRO_EVENTS',{headers:{Authorization:'Bearer dev:foreign-owner'}})).status,404);
  assert.equal((await app.request(path+'/commands',{method:'POST',headers:{Authorization:'Bearer dev:foreign-owner','Content-Type':'application/json'},body:JSON.stringify({commandId:'foreign',expectedRevision:1,type:'CAREER_PRO_EVENT_RESULT',payload})})).status,404);
 }finally{await client.close();}
});


test('repertoire notices stop offering a domain choice when its actual preseason owner has locked the window',()=>{
 for(const kind of ['HITTER','PITCHER'] as const){const c=refreshCareerRepertoireEvents(enteredKboCareer(kind)),id=kind==='HITTER'?'E88':'E86',choice=kind==='HITTER'?'SET_BATTING_APPROACH':'SET_PITCH_TRAINING',locked=confirmKboPreseasonPlan(c,c.revision),notice=careerRepertoireEventsView(locked).notices.find(e=>e.definitionId===id)!;
  assert.ok(notice);assert.ok(!notice.commands.includes(choice));assert.ok(notice.commands.includes('ACK_EVENT'));
  assert.throws(()=>resolveCareerRepertoireEvent(locked,locked.revision,{eventKey:notice.eventKey,eventVersion:notice.eventVersion,command:choice,...(kind==='HITTER'?{approach:'PULL' as const}:{pitchId:'P07' as const})}));
 }
});


test('archived or blocking-decision careers cannot resolve repertoire notices or expose a runnable action',()=>{
 const source=refreshCareerRepertoireEvents(enteredKboCareer('HITTER')),e=source.repertoireEvents!.notices.find(n=>n.definitionId==='E88')!;
 for(const phase of ['ARCHIVED','EVENT_DECISION'] as const){const c={...source,phaseContext:{phase} as typeof source.phaseContext},before=canonicalJson(c);assert.throws(()=>dispatch(c,'REPERTOIRE',e,'ACK_EVENT'));assert.equal(canonicalJson(c),before);assert.equal(careerRepertoireEventsView(c).notices.find(n=>n.eventKey===e.eventKey)!.commands.length,0);}
});

test('KBO flow serves eligible E14 and E15 choices through the normal saved career', async t => {
 const { db, client } = await createTestDb();
 t.after(() => client.close());
 const owner = 'role-review-owner';
 await seedAllowedSubject(db, owner);
 const app = createApp({ db, auth: { allowDevBearer: true } });
 const headers = { Authorization: 'Bearer dev:' + owner, 'Content-Type': 'application/json' };
 for (const [id, request, ability, role] of [
  ['E14', 'REQUEST_SP_REVIEW', 'STAMINA', 'SP'],
  ['E15', 'REQUEST_CP_REVIEW', 'COMPOSURE', 'CP'],
 ] as const) {
  const c = controlled(24, 'PITCHER'), player = c.world.players[c.protagonistKey]!;
  const club = c.world.clubs.find(row => row.id === c.protagonistClubId)!;
  player.position = 'RP';
  player.abilities = { ...player.abilities, [ability]: 600_000 };
  for (const key of club.firstTeam) {
   const other = c.world.players[key]!;
   if (key === c.protagonistKey || other.kind !== 'PITCHER') continue;
   other.position = 'RP';
   other.abilities = { ...other.abilities, [ability]: 599_999 };
  }
  const definition = eventDefinition(id);
  const event = createWorldEvent({
   definitionId: id, worldKey: c.world.worldKey, seasonKey: c.world.seasonKey,
   evidence: { version: 1, type: definition.evidenceDomain, fields: {
    playerSimulationKey: c.protagonistKey, worldSeasonId: c.world.seasonKey, adviceWindowId: 'api-role-window',
   } },
   resume: { worldKey: c.world.worldKey, seasonKey: c.world.seasonKey, phase: 'SEASON_PROGRESS',
    competitionKey: 'KBO', registrationKey: c.protagonistClubId, sourceRevision: c.revision },
   sourceSequence: 1, worldDay: 24,
  });
  c.advice = { schemaVersion: 1, worldKey: c.world.worldKey, playerKey: c.protagonistKey,
   rng: createStreams(c.world.seed, 'api-role-review-control').event, checkpoints: [], notices: [event],
   positionPlans: [], positionFits: null, roleReviews: [], restRequests: [] };
  const saveId = 'controlled-role-' + id;
  await seedSave(db, { id: saveId, ownerId: owner, revision: 0n, phase: 'SEASON_PROGRESS', state: { schemaVersion: 1, career: c } });
  const path = '/api/saves/' + saveId;
  const readFlow = async () => {
   const response = await app.request(path + '/screens/CAREER_FLOW', { headers });
   assert.equal(response.status, 200);
   return json<{ commands: { id: string; type: string; payload: Record<string, unknown> }[]; lines: { label: string; value: string }[] }>(response);
  };
  const flow = await readFlow(), selected = flow.commands.find(command => command.payload.command === request);
  assert.ok(selected);
  assert.equal(selected.type, 'CAREER_PRO_EVENT_ADVICE');
  assert.ok(flow.commands.some(command => command.payload.command === 'ACK_EVENT'));
  assert.ok(flow.commands.some(command => command.id === 'adv-season'));
  const apply = () => app.request(path + '/commands', { method: 'POST', headers,
   body: JSON.stringify({ commandId: 'review-' + id, expectedRevision: 0, type: selected.type, payload: selected.payload }) });
  const first = await apply();
  assert.equal(first.status, 200);
  assert.deepEqual(await json(await apply()), await json(first));
  const [saved] = await storedSave(db, saveId), next = (saved!.state as { career: KboCareer }).career;
  assert.equal(next.world.players[c.protagonistKey]!.position, role);
  assert.equal(next.advice?.roleReviews.length, 1);
  assert.equal(next.advice?.roleReviews[0]?.targetRole, role);
  const resolved = await readFlow();
  assert.ok(!resolved.commands.some(command => command.payload.command === request));
  assert.deepEqual(resolved.lines.find(line => line.label === '최근 보직 심사'), {
   label: '최근 보직 심사', value: (role === 'SP' ? '선발' : '마무리') + ' 보직 확정',
  });
 }
});

test('KBO E16 flow offers all ten COMMAND focus combinations and keeps the existing plan through the owned API',async t=>{
 const {db,client}=await createTestDb();t.after(()=>client.close());
 const owner='e16-owner',foreign='e16-foreign';
 await seedAllowedSubject(db,owner);await seedAllowedSubject(db,foreign);
 const app=createApp({db,auth:{allowDevBearer:true}}),headers={Authorization:'Bearer dev:'+owner,'Content-Type':'application/json'};
 const c=controlled(24,'PITCHER'),key=c.protagonistKey;
 for(const row of Object.values(c.records.games)){
  row.pitching[key]={...emptyPitching(),games:1,outs:3,BF:4,BB:1,K:3,starts:0,starterOuts:0,loadedBF:0,W:0,L:0,SV:0,HLD:0,BS:0,shutouts:0};
  const split={BF:0,outs:0,AB:0,H:0,TB:0,HR:0,BB:0,HBP:0,K:0};
  row.pitcherSplits[key]={L:{...split},R:{...split,BF:4,outs:3,AB:3,BB:1,K:3}};
 }
 const definition=eventDefinition('E16'),event=createWorldEvent({definitionId:'E16',worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,
  evidence:{version:1,type:definition.evidenceDomain,fields:{playerSimulationKey:key,worldSeasonId:c.world.seasonKey,adviceWindowId:'api-e16-window'}},
  resume:{worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,phase:'SEASON_PROGRESS',competitionKey:'KBO',registrationKey:c.protagonistClubId,sourceRevision:c.revision},sourceSequence:1,worldDay:24});
 c.advice={schemaVersion:1,worldKey:c.world.worldKey,playerKey:key,rng:createStreams(c.world.seed,'api-e16-control').event,checkpoints:[],notices:[event],positionPlans:[],positionFits:null,roleReviews:[],restRequests:[]};
 const before=canonicalJson(c),flow=kboPlayFlow(c)!,choices=flow.commands.filter(command=>command.payload.command==='CHOOSE_FOCUS'),keep=flow.commands.find(command=>command.payload.command==='KEEP_FOCUS')!;
 assert.equal(choices.length,10);assert.ok(keep);assert.equal(keep.type,'CAREER_PRO_EVENT_ADVICE');
 const expected=abilityKeys('PITCHER').flatMap((_,a,keys)=>keys.slice(a+1).map((_,offset)=>keys.filter((_,i)=>i!==a&&i!==a+1+offset))).filter(focus=>focus.includes('COMMAND'));
 assert.deepEqual(choices.map(command=>command.payload.focus),expected);
 assert.equal(new Set(choices.map(command=>command.id)).size,10);
 for(const command of choices){
  const focus=command.payload.focus as (keyof typeof ABILITY_LABELS)[];
  assert.equal(command.label,focus.map(ability=>ABILITY_LABELS[ability]).join(' · '));
  assert.equal(command.type,'CAREER_PRO_EVENT_ADVICE');
  const next=applyEngineCommand({schemaVersion:1,career:c},{commandId:command.id,expectedRevision:0,type:command.type,payload:command.payload}).nextState.career as KboCareer;
  assert.deepEqual(next.world.players[key]!.focus,focus);
  assert.deepEqual(next.records,c.records);
 }
 assert.equal(canonicalJson(c),before);
 assert.throws(()=>dispatch(c,'ADVICE',event,'CHOOSE_FOCUS',{focus:abilityKeys('PITCHER').filter(ability=>ability!=='COMMAND').slice(0,4)}),/FOCUS_SELECTION_REQUIRED/);
 const ineligible=structuredClone(c);for(const row of Object.values(ineligible.records.games))row.pitching[key]!.BB=0;
 assert.ok(!kboPlayFlow(ineligible)!.commands.some(command=>command.payload.command==='CHOOSE_FOCUS'));
 if(c.phaseContext.phase!=='SEASON_PROGRESS')throw new Error('fixture phase');
 const pending={...c,phaseContext:{...c.phaseContext,pendingGame:{} as NonNullable<typeof c.phaseContext.pendingGame>}};
 assert.ok(!kboPlayFlow(pending)!.commands.some(command=>command.type==='CAREER_PRO_EVENT_ADVICE'));
 for(const [index,command] of [choices[0]!,keep].entries()){
  const saveId='controlled-e16-'+index;
  await seedSave(db,{id:saveId,ownerId:owner,revision:0n,phase:'SEASON_PROGRESS',state:{schemaVersion:1,career:c}});
  const path='/api/saves/'+saveId,foreignHeaders={...headers,Authorization:'Bearer dev:'+foreign};
  const screen=await app.request(path+'/screens/CAREER_FLOW',{headers});assert.equal(screen.status,200);
  const body=await screen.text();assert.doesNotMatch(body,/"seed"|"rng"|potential|candidateScore/);
  assert.equal((await app.request(path+'/screens/CAREER_FLOW',{headers:foreignHeaders})).status,404);
  const post=(requestHeaders:typeof headers,extra:Record<string,unknown>={})=>app.request(path+'/commands',{method:'POST',headers:requestHeaders,body:JSON.stringify({commandId:'e16-choice',expectedRevision:0,type:command.type,payload:{...command.payload,...extra}})});
  assert.equal((await post(foreignHeaders)).status,404);
  assert.equal((await post(headers,{eventVersion:event.version+1})).status,400);
  const first=await post(headers);assert.equal(first.status,200);assert.deepEqual(await json(await post(headers)),await json(first));
  const [saved]=await storedSave(db,saveId),next=(saved!.state as {career:KboCareer}).career;
  assert.deepEqual(next.world.players[key]!.focus,command.payload.focus??c.world.players[key]!.focus);
  assert.equal(next.advice!.notices[0]!.status,'RESOLVED');assert.deepEqual(next.records,c.records);
 }
});

test('KBO E11 flow offers all fifteen focus combinations after a full futures-only season and hides them when ineligible',async t=>{
 const {db,client}=await createTestDb();t.after(()=>client.close());
 const owner='e11-owner',foreign='e11-foreign';
 await seedAllowedSubject(db,owner);await seedAllowedSubject(db,foreign);
 const app=createApp({db,auth:{allowDevBearer:true}}),headers={Authorization:'Bearer dev:'+owner,'Content-Type':'application/json'};
 const c=controlled(1,'HITTER'),key=c.protagonistKey,prevSeason=String(Number(c.world.seasonKey)-1),prevGameKey='api-e11-futures-1';
 c.records={revision:1,games:{[prevGameKey]:{gameKey:prevGameKey,worldDay:1,scope:{seasonKey:prevSeason,leagueKey:'FUTURES',phase:'REGULAR'},teams:{[c.protagonistClubId]:{games:1,W:1,L:0,T:0,R:1,RA:0}},batting:{},pitching:{},batterSplits:{},pitcherSplits:{},matchups:{}}}};
 c.health.games=[{evidence:{gameKey:prevGameKey,teamKey:'FUTURES:'+c.protagonistClubId,seasonKey:prevSeason,day:1,roster:[key],appearances:[]},result:{injured:[],recovered:[]}}];
 c.proSeasons=[{seasonKey:prevSeason,receiptKey:'controlled-e11-prev'} as unknown as NonNullable<KboCareer['proSeasons']>[number]];
 const definition=eventDefinition('E11'),event=createWorldEvent({definitionId:'E11',worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,
  evidence:{version:1,type:definition.evidenceDomain,fields:{playerSimulationKey:key,worldSeasonId:c.world.seasonKey,adviceWindowId:'api-e11-window'}},
  resume:{worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,phase:'SEASON_PROGRESS',competitionKey:'KBO',registrationKey:c.protagonistClubId,sourceRevision:c.revision},sourceSequence:1,worldDay:24});
 c.advice={schemaVersion:1,worldKey:c.world.worldKey,playerKey:key,rng:createStreams(c.world.seed,'api-e11-control').event,checkpoints:[],notices:[event],positionPlans:[],positionFits:null,roleReviews:[],restRequests:[]};
 const before=canonicalJson(c),flow=kboPlayFlow(c)!,choices=flow.commands.filter(command=>command.payload.command==='CHOOSE_FOCUS'),keep=flow.commands.find(command=>command.payload.command==='KEEP_FOCUS')!;
 assert.equal(choices.length,15);assert.ok(keep);assert.equal(keep.type,'CAREER_PRO_EVENT_ADVICE');
 const expected=abilityKeys('HITTER').flatMap((_,a,keys)=>keys.slice(a+1).map((_,offset)=>keys.filter((_,i)=>i!==a&&i!==a+1+offset)));
 assert.deepEqual(choices.map(command=>command.payload.focus),expected);
 assert.equal(new Set(choices.map(command=>command.id)).size,15);
 assert.equal(canonicalJson(c),before);
 const ineligible=structuredClone(c);
 const kboGameKey='api-e11-kbo-1';
 ineligible.records.games[kboGameKey]={gameKey:kboGameKey,worldDay:2,scope:{seasonKey:prevSeason,leagueKey:'KBO',phase:'REGULAR'},teams:{[c.protagonistClubId]:{games:1,W:1,L:0,T:0,R:1,RA:0}},batting:{},pitching:{},batterSplits:{},pitcherSplits:{},matchups:{}};
 ineligible.health.games=[...ineligible.health.games,{evidence:{gameKey:kboGameKey,teamKey:'KBO:'+c.protagonistClubId,seasonKey:prevSeason,day:2,roster:[key],appearances:[]},result:{injured:[],recovered:[]}}];
 assert.ok(!kboPlayFlow(ineligible)!.commands.some(command=>command.payload.command==='CHOOSE_FOCUS'));
 assert.ok(kboPlayFlow(ineligible)!.commands.some(command=>command.payload.command==='KEEP_FOCUS'));
 if(c.phaseContext.phase!=='SEASON_PROGRESS')throw new Error('fixture phase');
 const pending={...c,phaseContext:{...c.phaseContext,pendingGame:{} as NonNullable<typeof c.phaseContext.pendingGame>}};
 assert.ok(!kboPlayFlow(pending)!.commands.some(command=>command.type==='CAREER_PRO_EVENT_ADVICE'));
 for(const [index,command] of [choices[0]!,keep].entries()){
  const saveId='controlled-e11-'+index;
  await seedSave(db,{id:saveId,ownerId:owner,revision:0n,phase:'SEASON_PROGRESS',state:{schemaVersion:1,career:c}});
  const path='/api/saves/'+saveId,foreignHeaders={...headers,Authorization:'Bearer dev:'+foreign};
  const screen=await app.request(path+'/screens/CAREER_FLOW',{headers});assert.equal(screen.status,200);
  const body=await screen.text();assert.doesNotMatch(body,/"seed"|"rng"|potential|candidateScore/);
  assert.equal((await app.request(path+'/screens/CAREER_FLOW',{headers:foreignHeaders})).status,404);
  const post=(requestHeaders:typeof headers,extra:Record<string,unknown>={})=>app.request(path+'/commands',{method:'POST',headers:requestHeaders,body:JSON.stringify({commandId:'e11-choice',expectedRevision:0,type:command.type,payload:{...command.payload,...extra}})});
  assert.equal((await post(foreignHeaders)).status,404);
  assert.equal((await post(headers,{eventVersion:event.version+1})).status,400);
  const first=await post(headers);assert.equal(first.status,200);assert.deepEqual(await json(await post(headers)),await json(first));
  const [saved]=await storedSave(db,saveId),next=(saved!.state as {career:KboCareer}).career;
  assert.deepEqual(next.world.players[key]!.focus,command.payload.focus??c.world.players[key]!.focus);
  assert.equal(next.advice!.notices[0]!.status,'RESOLVED');assert.deepEqual(next.records,c.records);
 }
});

test('KBO and US E17, E18, E20, and E26 flows serve navigate and acknowledge choices and resolve cleanly',()=>{
 const cases=[
  ['E17','OPEN_STYLE','S22'],
  ['E18','OPEN_STYLE','S22'],
  ['E20','OPEN_DEVELOPMENT','S22'],
  ['E26','OPEN_COMPETITION','S16'],
 ] as const;
 const flow=(c:KboCareer|UsCareer)=>'protagonistOrganizationId' in c?usFlow(c):kboPlayFlow(c)!;
 for(const base of [controlled(1,'HITTER'),activeUsCareer('HITTER')]){
  const key=base.protagonistKey,isUs='protagonistOrganizationId' in base,team=isUs?base.protagonistOrganizationId:base.protagonistClubId;
  const league=isUs?base.registration.level:'KBO',seasonKey=base.world.seasonKey;
  base.phaseContext={phase:'SEASON_PROGRESS',nextWorldDay:2,pendingGame:null};
  for(const [id,nav,screen] of cases){
   const c=structuredClone(base),definition=eventDefinition(id);
   const event=createWorldEvent({definitionId:id,worldKey:c.world.worldKey,seasonKey,
    evidence:{version:1,type:definition.evidenceDomain,fields:{playerSimulationKey:key,worldSeasonId:seasonKey,adviceWindowId:'api-'+id}},
    resume:{worldKey:c.world.worldKey,seasonKey,phase:'SEASON_PROGRESS',competitionKey:league,registrationKey:team,sourceRevision:c.revision},
    sourceSequence:1,worldDay:1});
   c.advice={schemaVersion:1,worldKey:c.world.worldKey,playerKey:key,rng:createStreams(c.world.seed,'api-'+id).event,
    checkpoints:[],notices:[event],positionPlans:[],positionFits:null,roleReviews:[],restRequests:[]};
   const before=canonicalJson(c);
   const options=flow(c).commands.filter(row=>row.type==='CAREER_PRO_EVENT_ADVICE'&&row.payload.eventKey===event.eventKey);
   assert.deepEqual(options.map(row=>row.payload.command),[nav,'ACK_EVENT']);
   const pending=structuredClone(c);
   if(pending.phaseContext.phase!=='SEASON_PROGRESS')throw new Error('fixture phase');
   pending.phaseContext.pendingGame={} as NonNullable<typeof pending.phaseContext.pendingGame>;
   assert.deepEqual(flow(pending).commands.filter(row=>row.type==='CAREER_PRO_EVENT_ADVICE'),[]);
   for(const option of options){
    const applied=applyEngineCommand({schemaVersion:1,career:c},{commandId:option.id,expectedRevision:0,type:option.type,payload:option.payload});
    const next=applied.nextState.career as typeof c;
    assert.equal(next.advice!.notices[0]!.status,'RESOLVED');
    assert.deepEqual(next.world,c.world);assert.deepEqual(next.records,c.records);
    assert.deepEqual(flow(next).commands.filter(row=>row.payload.eventKey===event.eventKey),[]);
    if(option.payload.command===nav)assert.equal((applied.summary.navigation as {targetScreen?:string}|undefined)?.targetScreen,screen);
    else assert.equal(applied.summary.navigation,undefined);
   }
   assert.equal(canonicalJson(c),before);
  }
 }
});
