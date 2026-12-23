import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '@playball/engine';
import {createTestDb,seedAllowedSubject,seedSave} from '@playball/db';
import {createApp} from '../src/app.js';
import {json} from './json.js';
import {storedSave} from './stored-save.js';
import type {FlowScreen} from '../src/career-flow-screen.js';
import {UNITS_PER_POINT} from '@playball/rules';
import {enteredKboCareer} from '../../../packages/engine/test/fixtures.js';
import {applyEngineCommand} from '../src/engine-command.js';
import {careerFlowScreen} from '../src/career-flow-screen.js';
import {kboDepartureFlow,kboDepartureOptions} from '../src/career-kbo-departure-shell.js';
import type {SaveState} from '../src/engine-command.js';

const body=(name:string,payload:unknown)=>({commandId:'controlled-departure',expectedRevision:0,type:'CAREER_KBO_DEPARTURE_'+name,payload});

function completedReview():engine.KboCareer{
 const c=enteredKboCareer(),key=c.protagonistKey,clubId=c.protagonistClubId,ids=c.world.clubs.map(x=>x.id);
 const year=Array.from({length:32},(_,i)=>2042+i).find(y=>{
  const window=JSON.stringify(['kbo-overseas-fa',c.world.worldKey,String(y),key]);
  return engine.nextInteger(engine.createWorldStream(c.world.seed,JSON.stringify(['kbo-overseas-fa-offers',window]),'roster'),4).value>0;
 })!;
 const season=String(year);
 c.world.seasonKey=season;
 c.seasonGrowth={...c.seasonGrowth,seasonKey:season};
 c.world.calendar=engine.createSeasonCalendar(year,'calendar-2');
 for(const contract of Object.values(c.world.contracts))contract.seasonKey=season;
 for(const book of Object.values(c.world.repertoires))book.seasonId=season;
 c.phaseContext={phase:'SEASON_REVIEW'};
 c.events=[];
 c.military={status:'COMPLETED',applications:[]};
 c.seasonClose={receiptKey:'controlled-kbo-close',seasonKey:season,sourceRevision:c.revision,agingLossUnits:0,trainingForfeited:false};
 c.days=engine.createKboDayLedger(c.world);
 c.competitionSchedule={receiptKey:'controlled-kbo-schedule',seasonKey:season,sourceRevision:c.revision,
  confirmedRevision:c.revision,openingRosterReceiptKey:'controlled-kbo-roster',leagues:engine.createKboSeasonSchedules(ids,season,c.world.calendar)};
 let postseason=engine.createKboPostseason(season,ids.slice(0,5));
 for(let game=engine.nextKboPostseasonGame(postseason);game;game=engine.nextKboPostseasonGame(postseason)){
  postseason=engine.recordKboPostseasonGame(postseason,game.homeTeamKey);
 }
 c.postseason=postseason;
 c.freeAgents=engine.nextKboFreeAgentYear({worldKey:c.world.worldKey,seed:c.world.seed,seasonKey:season,
  difficulty:c.difficulty,registeredKeys:Object.keys(c.world.players)});
 const player=c.world.players[key]!;
 player.abilities=Object.fromEntries(Object.keys(player.abilities).map(k=>[k,80*UNITS_PER_POINT]));
 player.potential={...player.abilities};
 player.careerPeaks={...player.abilities};
 const club=c.world.clubs.find(x=>x.id===clubId)!,opponent=ids.find(id=>id!==clubId)!;
 const row={games:1,W:0,L:0,T:1,R:0,RA:0};
 for(let y=year-8;y<=year;y++){
  const yearKey=String(y);
  for(let day=1;day<=100;day++){
   const gameKey=JSON.stringify(['controlled-registration',y,day]);
   c.records.games[gameKey]={gameKey,worldDay:day,scope:{seasonKey:yearKey,leagueKey:'KBO',phase:'REGULAR'},
    teams:{[clubId]:row,[opponent]:row},batting:{},pitching:{},batterSplits:{},pitcherSplits:{},matchups:{}};
   c.health.games=[...c.health.games,{evidence:{gameKey,teamKey:'KBO:'+clubId,seasonKey:yearKey,day,roster:[key],appearances:[]},result:{injured:[],recovered:[]}}];
  }
 }
 c.proSeasons=Array.from({length:8},(_,i)=>({seasonKey:String(year-8+i)} as engine.KboSeasonArchive));
 club.firstTeam=engine.selectKboFirstTeamRoster(club.roster.map(k=>c.world.players[k]!));
 return c;
}

test('KBO departure flow seals E62, validates revisions and declines without altering the original contract',()=>{
 const c=completedReview(),initial:SaveState={schemaVersion:1,career:c};
 const button=kboDepartureOptions(c).find(command=>command.id==='posting-invite')!;
 const opened=applyEngineCommand(initial,body('POSTING_INVITE',button.payload));
 assert.deepEqual(opened.eventIds,['E62']);
 assert.equal(c.events.length,0);
 const decline=kboDepartureFlow(opened.nextState)!.commands.find(choice=>choice.id==='posting-stay')!;assert.match(decline.confirm??'',/잔류할까요/);
 assert.throws(()=>applyEngineCommand(opened.nextState,body('POSTING_DECLINE',{...decline.payload,worldDay:30})),/INVALID_PAYLOAD/);
 assert.throws(()=>applyEngineCommand(opened.nextState,body('POSTING_DECLINE',{...decline.payload,careerRevision:c.revision})),/CAREER_REVISION_CHANGED/);
 const declined=applyEngineCommand(opened.nextState,body('POSTING_DECLINE',decline.payload));
 const kbo=declined.nextState.career as engine.KboCareer;
 assert.deepEqual(kbo.world.contracts[c.protagonistKey],c.world.contracts[c.protagonistKey]);
 assert.equal(kbo.events.find(event=>event.definitionId==='E62')?.status,'RESOLVED');
 assert.equal(kboDepartureOptions(kbo).some(command=>command.id==='posting-invite'),false);
 assert.equal(declined.nextState.kboDeparture,undefined);
});

test('overseas FA review preserves the domestic contract when remaining and blocks bypass via the next season command',()=>{
 const c=completedReview(),initial:SaveState={schemaVersion:1,career:c};
 const button=kboDepartureOptions(c).find(command=>command.id==='overseas-open')!;
 const opened=applyEngineCommand(initial,body('OVERSEAS_OPEN',button.payload)).nextState;
 const review=kboDepartureFlow(opened)!;
 assert.ok(review.title.includes('해외 FA'));
 assert.throws(()=>applyEngineCommand(opened,{...body('unused',{careerRevision:review.careerRevision}),type:'CAREER_KBO_PLAY_NEXT_YEAR'}),/KBO_DEPARTURE_DECISION_REQUIRED/);
 assert.throws(()=>applyEngineCommand(opened,body('OVERSEAS_EXPIRE',{careerRevision:review.careerRevision})),/KBO_OVERSEAS_FA_OFFER_ACTIVE/);
 const remain=review.commands.find(choice=>choice.id==='departure-remain')!;
 const next=applyEngineCommand(opened,body('OVERSEAS_REMAIN',remain.payload)).nextState.career as engine.KboCareer;
 assert.deepEqual(next.world,c.world);
 assert.equal(next.overseasFa?.windows[0]?.status,'REJECTED');
});

test('overseas FA sign commits the US registration and both domestic roots atomically',()=>{
 const c=completedReview(),initial:SaveState={schemaVersion:1,career:c};
 const opened=applyEngineCommand(initial,body('OVERSEAS_OPEN',{careerRevision:c.revision})).nextState;
 const sign=kboDepartureFlow(opened)!.commands.find(command=>command.id.startsWith('departure-sign-'))!;
 const before=JSON.stringify(opened);
 assert.throws(()=>applyEngineCommand(opened,body('OVERSEAS_SIGN',{...sign.payload,offerKey:'foreign-offer'})),/KBO_OVERSEAS_FA_OFFER_NOT_FOUND/);
 const result=applyEngineCommand(opened,body('OVERSEAS_SIGN',sign.payload)).nextState;
 assert.equal(JSON.stringify(opened),before);
 const us=result.career as engine.UsCareer,departure=result.kboDeparture as engine.KboCareer;
 const host=result.collegeNationalHost as engine.CollegeLeagueHost;
 assert.equal(us.mode,'US_CAREER');
 assert.equal(us.kboTransfer?.source,'OVERSEAS_FA');
 assert.equal(departure.phaseContext.phase,'ARCHIVED');
 assert.equal(departure.world.players[c.protagonistKey],undefined);
 assert.deepEqual(host.game.world,departure.world);
 assert.deepEqual(host.game.records,departure.records);
 assert.deepEqual(host.departure,{kboRevision:departure.revision,usActivationReceiptKey:us.activation.receiptKey});
 assert.equal(us.inventory.clubs.find(org=>org.id===us.protagonistOrganizationId)?.availableBudgetUsd,80_000_000-us.contract.annualSalaryUsd);
 assert.equal(departure.world.clubs.find(club=>club.id===c.protagonistClubId)?.budgetWon,c.world.clubs.find(club=>club.id===c.protagonistClubId)?.budgetWon);
 assert.deepEqual(engine.usCareerView(JSON.parse(JSON.stringify(us))),engine.usCareerView(us));
});
test('a posting and overseas FA negotiation can actually pass one game day or reach the deadline without playing a game',()=>{
 for(const kind of ['POSTING','OVERSEAS'] as const){
  const c=completedReview(),key=c.protagonistKey;
  const player=c.world.players[key]!;
  player.abilities=Object.fromEntries(Object.keys(player.abilities).map(k=>[k,90*UNITS_PER_POINT]));
  player.potential={...player.abilities};player.careerPeaks={...player.abilities};
  let state:SaveState={schemaVersion:1,career:c};
  const resolve=(name:string,stage:SaveState)=>{const option=kboDepartureFlow(stage)?.commands.find(x=>x.id===name);assert.ok(option,'missing '+name);return applyEngineCommand(stage,{...body('',option.payload),type:option.type}).nextState;};
  if(kind==='POSTING'){
   state=applyEngineCommand(state,body('POSTING_INVITE',{careerRevision:c.revision})).nextState;
   for(const choice of ['posting-request','posting-decide','posting-offers'])state=resolve(choice,state);
  }else state=applyEngineCommand(state,body('OVERSEAS_OPEN',{careerRevision:c.revision})).nextState;
  const initial=state.career as engine.KboCareer;
  const original=JSON.stringify(initial),day=kboDepartureFlow(state)!.commands.find(x=>x.id==='departure-day');
  assert.ok(day,'the player must have a way to pass a negotiation day');
  assert.match(kboDepartureFlow(state)!.lines.at(-1)!.value,/30게임일/);
  state=resolve('departure-day',state);
  assert.equal(JSON.stringify(initial),original);
  assert.match(kboDepartureFlow(state)!.lines.at(-1)!.value,/29게임일/);
  assert.throws(()=>applyEngineCommand(state,{...body('',day.payload),type:day.type}),/CAREER_REVISION_CHANGED/);
  assert.throws(()=>applyEngineCommand(state,body(kind+'_ADVANCE',{careerRevision:(state.career as engine.KboCareer).revision,span:'DAY',worldDay:999})),/INVALID_PAYLOAD/);
  const snapshot=JSON.parse(JSON.stringify(state)) as SaveState;
  assert.deepEqual(kboDepartureFlow(snapshot),kboDepartureFlow(state));
  assert.ok(kboDepartureFlow(state)!.commands.find(x=>x.id==='departure-deadline')?.confirm);
  const final=resolve('departure-deadline',snapshot);
  const expired=final.career as engine.KboCareer;
  assert.equal((kind==='POSTING'?expired.posting?.windows:expired.overseasFa?.windows)?.at(-1)?.status,'EXPIRED');
  assert.equal(expired.revision,initial.revision+2);
  assert.equal(kboDepartureFlow(final),null);
  assert.deepEqual(expired.world,c.world);assert.deepEqual(expired.records,c.records);assert.deepEqual(expired.days,c.days);
  const nextKind=kind==='POSTING'?'OVERSEAS':'POSTING';
  if(nextKind==='OVERSEAS'){
   const option=kboDepartureOptions(expired).find(x=>x.id==='overseas-open');assert.ok(option);
   const next=applyEngineCommand(final,{...body('',option.payload),type:option.type}).nextState.career as engine.KboCareer;
   assert.equal(next.overseasFa!.windows.at(-1)!.issuedWorldDay,expired.posting!.windows.at(-1)!.expiresWorldDay);
  }
 }
});


test('saved KBO departure: replaying the wait receipt after reload never consumes another day',async t=>{
 const {db,client}=await createTestDb();
 t.after(()=>client.close());
 const owner='negotiation-owner',id='negotiation-clock';
 await seedAllowedSubject(db,owner);
 const c=completedReview(),state=applyEngineCommand({schemaVersion:1,career:c},body('OVERSEAS_OPEN',{careerRevision:c.revision})).nextState;
 await seedSave(db,{id,ownerId:owner,mode:'CAREER',revision:0n,phase:'SEASON_REVIEW',state});
 const app=createApp({db,auth:{allowDevBearer:true}});
 const headers={Authorization:'Bearer dev:'+owner,'Content-Type':'application/json'},path='/api/saves/'+id;
 const flow=async()=>{const r=await app.request(path+'/screens/CAREER_FLOW',{headers});assert.equal(r.status,200,r.status===200?undefined:await r.text());return json<FlowScreen>(r);};
 const first=await flow(),button=first.commands.find(x=>x.id==='departure-day');assert.ok(button);
 const send=(commandId:string)=>app.request(path+'/commands',{method:'POST',headers,body:JSON.stringify({
  commandId,expectedRevision:0,type:button.type,payload:button.payload})});
 const changed=await send('one-day');assert.equal(changed.status,200);const receipt=await json(changed);
 const after=await flow();assert.ok(after.lines.some(l=>l.value==='29게임일 남음'));
 const replay=await send('one-day');assert.equal(replay.status,200);assert.deepEqual(await json(replay),receipt);
 assert.equal((await send('stale-day')).status,409);
 const [saved]=await storedSave(db,id);assert.equal(saved?.revision,1n);
 assert.deepEqual(await flow(),after);
});


test('season review distinguishes registered service from posting, domestic FA and overseas FA availability',()=>{
 const c=completedReview(),firstQualified=Number(c.world.seasonKey)-5;
 c.health.games=c.health.games.filter(row=>Number(row.evidence.seasonKey)>=firstQualified);
 const short=careerFlowScreen({schemaVersion:1,career:c});
 assert.ok(short.lines.some(row=>row.label==='1군 등록 연차'&&row.value.includes('6시즌')));
 assert.ok(short.lines.some(row=>row.label==='등록 연차 기준'&&row.value==='포스팅 1시즌 남음 · 국내 FA 2시즌 남음 · 해외 FA 3시즌 남음'));
 assert.equal(short.commands.some(command=>['posting-invite','overseas-open'].includes(command.id)),false);
 const eligible=completedReview(),seasonReview=careerFlowScreen({schemaVersion:1,career:eligible});
 assert.ok(seasonReview.lines.some(row=>row.label==='등록 연차 기준'&&row.value==='포스팅 충족 · 국내 FA 충족 · 해외 FA 충족'));
 eligible.military={status:'UNRESOLVED',applications:[]};
 const blocked=careerFlowScreen({schemaVersion:1,career:eligible});
 assert.ok(blocked.lines.some(row=>row.label==='해외 진출 조건'&&row.value.includes('병역')));
 assert.equal(blocked.commands.some(command=>['posting-invite','overseas-open'].includes(command.id)),false);
});
