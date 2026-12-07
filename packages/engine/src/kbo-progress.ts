import { measureEngine, measureEngineClone } from './engine-timing.js';
import {observeProCareerAwardGame,refreshProCareerAwards} from './pro-career-awards.js';
import {refreshProCareerResultEvents} from './pro-career-results.js';
import {refreshCareerRepertoireEvents} from './repertoire-events.js';
import {careerBattingApproaches} from './repertoire-events.js';
import {prepareCareerAdviceGame,careerPositionFits,refreshProCareerAdvice,settleCareerAdviceRest,observeProCareerPositionAppearance} from './pro-career-advice.js';
import {formPitcherRivalFromGame} from './pitcher-rival.js';
import {raiseProHiddenTraitNotice} from './pro-trait-notices.js';
import {settleRelationshipDirectDuels} from './relationships.js';
import {refreshCareerSeasonGoals} from './season-goals.js';
import {consumeCareerRoleReview} from './career-agent.js';
import {settleKboPersonalPayrollDay} from './career-payroll.js';
import {registeredPitchLearningSettler,registerPitchLearning,registerPitchLearningCalendar} from './pitch-learning-progress.js';
import {closeKboNpcMilitaryCalendarDay,repairKboFuturesGameDepth,settleKboNpcMilitaryPayrollDay} from './kbo-npc-military.js';
import {kboReturnConditionMultiplier,settleKboReturnConditionDay} from './kbo-return-condition.js';
import {kboContractPaymentBalance} from './kbo-contract-payments.js';
import {settleKboServicePayrollDay} from './kbo-service-payroll.js';
import {settleKboArmyTeamReunions,settleKboReturnedTeamReunions,settleKboAiTeamReunions} from './kbo-team-reunions.js';
import {settleKboOpponentReunions} from './kbo-reunion-events.js';
import {closeKboMilitaryCalendarDay} from './kbo-military-events.js';
import type {KboCareer} from './kbo-career-entry.js';
import {assertKboCareerRevision as assertCareerRevision} from './kbo-career-version.js';
import type {CompetitionGameWorld,HighSchoolGameContext,HighSchoolGameJob} from './high-school-game.js';
import {prepareSchoolCompetitionGame,advanceHighSchoolGame,commitSchoolCompetitionGame} from './high-school-game.js';
import {createKboCompetitionGameWorld,projectKboCompetitionGameWorld} from './kbo-game-world.js';
import {closeKboCompetitionDay,createKboDayLedger} from './kbo-day.js';
import type {KboLeagueKey} from './kbo-day.js';
import type {ScheduledGame} from './schedule.js';
import {refreshCareerTraits,settleStarterSeasonTraits} from './high-school-traits.js';
import {recordTotals} from './records.js';
import type {GameContribution} from './records.js';
import {raiseKboWindowEvent} from './kbo-windows.js';
import {reviewKboCallup,reviewKboAiRosters} from './kbo-callup.js';
import type {BattingLine} from './types.js';
import {assertSangmuEmergency,createSangmuEmergency,reconcileSangmuEmergency} from './kbo-sangmu-emergency.js';

export interface KboPendingGame {leagueKey:KboLeagueKey;job:HighSchoolGameJob;restProof?:{ordinaryStarter:string;actualStarter:string}}
export type KboSeasonProgress={phase:'SEASON_PROGRESS';nextWorldDay:number;pendingGame:KboPendingGame|null};
export type KboProgressStop='CHUNK_LIMIT'|'ENGINE_LIMIT'|'DAY_CLOSED'|'MAJOR_EVENT'|'HEALTH_CHANGE'|'SEASON_REVIEW'|'CONTRACT_DECISION_REQUIRED';
export interface KboProgressResult {career:KboCareer;stopReason:KboProgressStop;plateAppearances:number;completedInnings:number;daysClosed:number}
const LEAGUES:readonly KboLeagueKey[]=['KBO','FUTURES'];
const schedulesOf=(c:KboCareer)=>c.competitionSchedule!.leagues;
const lastDay=(c:KboCareer)=>Math.max(...LEAGUES.flatMap(l=>schedulesOf(c)[l].map(g=>g.worldDay)));
const firstDay=(c:KboCareer)=>Math.min(...LEAGUES.flatMap(l=>schedulesOf(c)[l].map(g=>g.worldDay)));

/** A settled service principal pauses before another game; a chosen contract extension owns resuming it. */
function contractDecisionRequired(c:KboCareer):boolean {const p=c.world.contracts[c.protagonistKey]!.servicePay;return !!p && p.ledger.resume!==null && kboContractPaymentBalance(p.ledger).remainingPaidGameDays===0;}


/** The schedule is sealed only after the confirmed opening registration, before any game can be played. */
function sealKboLearningCalendars(c:KboCareer):void {
 const keys=new Set([...Object.entries(c.world.repertoires).filter(([,b])=>b.learning).map(([key])=>key),...Object.entries(c.sangmu?.members??{}).filter(([,m])=>m.repertoire?.learning).map(([key])=>key)]);
 if(!keys.size)return;
 const bind=(key:string,league:KboLeagueKey,team:string)=>{const member=c.sangmu?.members[key],book=member?.repertoire??c.world.repertoires[key]!,planned=schedulesOf(c)[league].filter(g=>g.homeTeamKey===team||g.awayTeamKey===team),next=registerPitchLearningCalendar(registerPitchLearning(book,c.world.worldKey,key,planned.length,book.learning!.registration?.openingInjured??Object.hasOwn(c.health.injuries,key)),planned);if(member)member.repertoire=next;else c.world.repertoires[key]=next;keys.delete(key);};
 for(const league of LEAGUES){const projected=createKboCompetitionGameWorld(c.world,league,c.protagonistKey,c.sangmu);for(const team of projected.schools)for(const key of team.roster)if(keys.has(key))bind(key,league,team.id);}
 // Unregistered service players still close zero-registration quarters against their original club calendar.
 for(const key of keys){const club=c.world.clubs.find(t=>t.roster.includes(key)),member=c.sangmu?.members[key];if(!club&&!member)throw new RangeError('MISSING_LEARNING_REGISTRATION_TEAM');bind(key,key===c.protagonistKey?(c.registration.competitionKey??(c.registration.firstTeam?'KBO':'FUTURES')):club?.firstTeam.includes(key)?'KBO':'FUTURES',club?.id??member!.program.originalClubId);}
}

/** PRESEASON_SETUP → SEASON_PROGRESS. Needs the confirmed plan, opening roster and schedule; replays are rejected. */
export function startKboRegularSeason(source:KboCareer,expectedRevision:number):KboCareer {
 assertCareerRevision(source,expectedRevision);
 if(source.phaseContext.phase!=='PRESEASON_SETUP' || !source.preseasonPlan || !source.openingRoster || !source.competitionSchedule || source.days)throw new RangeError('KBO_SEASON_NOT_READY');
 const career=structuredClone(source);
 if(career.sangmu && career.competitionSchedule!.leagues.FUTURES.some(g=>g.homeTeamKey==='SANGMU' || g.awayTeamKey==='SANGMU')){
  assertSangmuEmergency(career.sangmu,career.world);
  career.sangmu.emergency??=createSangmuEmergency(career.world);career.sangmu.emergency.schemaVersion=2;if(career.schemaVersion<5)career.schemaVersion=5;
 }
 sealKboLearningCalendars(career);
 career.days=createKboDayLedger(career.world);
 career.phaseContext={phase:'SEASON_PROGRESS',nextWorldDay:firstDay(career),pendingGame:null};
 career.revision++;return career;
}

/** Server-internal world AI context for one league. Rotations follow each club's own games in that league. Never sent to clients. */
export function kboGameContext(career:KboCareer,leagueKey:KboLeagueKey):HighSchoolGameContext {
 const world=createKboCompetitionGameWorld(career.world,leagueKey,career.protagonistKey,career.sangmu);
 return buildKboGameContext(career,leagueKey,world);
}

function buildKboGameContext(career:KboCareer,leagueKey:KboLeagueKey,world:CompetitionGameWorld):HighSchoolGameContext {
 const starters:Record<string,string>=Object.create(null) as Record<string,string>,recentBatting:Record<string,BattingLine>=Object.create(null) as Record<string,BattingLine>;
 const scope={leagueKey,phase:'REGULAR' as const,seasonKey:career.world.seasonKey};
 const leagueGames=Object.entries(career.records.games).filter(([,game])=>game.scope.leagueKey===scope.leagueKey && game.scope.seasonKey===scope.seasonKey && game.scope.phase===scope.phase);
 const gamesByClub=new Map<string,GameContribution[]>(world.schools.map(club=>[club.id,[]]));
 const recentPitchingOuts:Record<string,number>=Object.create(null) as Record<string,number>;
 for(const [,game] of leagueGames){
  for(const clubId of Object.keys(game.teams))gamesByClub.get(clubId)?.push(game);
  for(const [key,line] of Object.entries(game.pitching)){
   const outs=(recentPitchingOuts[key]??0)+line.outs;
   if(!Number.isSafeInteger(outs)||outs<0)throw new RangeError('INVALID_RECORD_SUM');
   recentPitchingOuts[key]=outs;
  }
 }
 for(const club of world.schools){
  const available=club.roster.filter(k=>world.players[k]!.kind==='PITCHER' && !Object.hasOwn(career.health.injuries,k)).sort();
  const rotation=available.filter(k=>world.players[k]!.position==='SP'),pool=rotation.length?rotation:available;
  if(pool.length===0)throw new RangeError('NO_HEALTHY_KBO_PITCHER');
  const clubGames=gamesByClub.get(club.id)!;
  starters[club.id]=pool[clubGames.length%pool.length]!;
  // 41/44: lineup competition reads the last completed 20-team-game block of this league, like school play.
  clubGames.sort((a,b)=>a.worldDay-b.worldDay || (a.gameKey<b.gameKey?-1:1));
  const review=Math.floor(clubGames.length/20)*20,block=new Set(clubGames.slice(Math.max(0,review-20),review).map(g=>g.gameKey));
  if(block.size){const reviewed=recordTotals({...career.records,games:Object.fromEntries(leagueGames.filter(([k])=>block.has(k)))},scope);for(const key of club.roster)if(Object.hasOwn(reviewed.batting,key))recentBatting[key]=reviewed.batting[key]!;}
 }
 const condition=kboReturnConditionMultiplier(career);
 return {difficulty:career.difficulty,unavailableKeys:Object.keys(career.health.injuries).filter(k=>Object.hasOwn(world.players,k)),starters,recentBatting,recentPitchingOuts:{...recentPitchingOuts},traits:career.traits?.owned??{},approaches:careerBattingApproaches(career),positionFits:careerPositionFits(career),...(condition===1?{}:{conditionMultipliers:{[career.protagonistKey]:condition}})};
}

function gamesOnDate(career:KboCareer,day:number):{leagueKey:KboLeagueKey;game:ScheduledGame}[] {
 return LEAGUES.flatMap(leagueKey=>schedulesOf(career)[leagueKey].filter(g=>g.worldDay===day).map(game=>({leagueKey,game})))
  .sort((a,b)=>a.leagueKey===b.leagueKey?(a.game.simulationKey<b.game.simulationKey?-1:1):(a.leagueKey<b.leagueKey?-1:1));
}

/** Bounded server worker: plays the date queue (KBO then FUTURES) in safe chunks, merges only the pitchers a game actually
 * touched, and closes the day for both leagues at once. A pending game survives chunk limits and JSON round trips. */
export function advanceKboCareer(source:KboCareer,expectedRevision:number,maxDays=1):KboProgressResult {
 return advanceKboCareerStep(source,expectedRevision,maxDays,false);
}

/** The first step detaches the source. Later steps reuse the private result and keep normal command boundaries. */
export function advanceKboCareerRun(
 source:KboCareer,expectedRevision:number,dayBudget:number,shouldContinue:()=>boolean,
 nationalStopDay:(career:Readonly<KboCareer>)=>number|undefined,
):KboProgressResult {
 if(!Number.isSafeInteger(dayBudget)||dayBudget<1)throw new RangeError('INVALID_ADVANCE_DAYS');
 const step=(career:KboCareer,revision:number,maxDays:number,owned:boolean):KboProgressResult=>{
  const phase=career.phaseContext;
  const boundary=phase.phase==='SEASON_PROGRESS'?nationalStopDay(career):undefined;
  const remaining=phase.phase==='SEASON_PROGRESS'&&boundary!==undefined?boundary-phase.nextWorldDay:maxDays;
  if(remaining===0)throw new RangeError('NATIONAL_DECISION_REQUIRED');
  const result=advanceKboCareerStep(career,revision,Math.min(maxDays,remaining),owned);
  const next=result.career.phaseContext;
  if(result.stopReason==='DAY_CLOSED'&&next.phase==='SEASON_PROGRESS'&&next.nextWorldDay===boundary){
   return {...result,stopReason:'MAJOR_EVENT'};
  }
  return result;
 };
 let result=step(source,expectedRevision,Math.min(7,dayBudget),false);
 let daysClosed=result.daysClosed,plateAppearances=result.plateAppearances,completedInnings=result.completedInnings;
 for(let i=0;i<200_000&&(result.stopReason==='CHUNK_LIMIT'||result.stopReason==='DAY_CLOSED')&&result.career.phaseContext.phase==='SEASON_PROGRESS'&&shouldContinue()&&daysClosed<dayBudget;i++){
  result=step(result.career,result.career.revision,Math.min(7,dayBudget-daysClosed),true);
  daysClosed+=result.daysClosed;
  plateAppearances+=result.plateAppearances;
  completedInnings+=result.completedInnings;
 }
 return {...result,daysClosed,plateAppearances,completedInnings};
}

function advanceKboCareerStep(source:KboCareer,expectedRevision:number,maxDays:number,owned:boolean):KboProgressResult {
 assertCareerRevision(source,expectedRevision);
 if(source.events.some(e=>e.status==='OPEN'&&['E44','E47','E48'].includes(e.definitionId)))throw new RangeError('NATIONAL_DECISION_REQUIRED');
 if(source.phaseContext.phase!=='SEASON_PROGRESS' || !source.days || !source.competitionSchedule)throw new RangeError('INVALID_CAREER_PHASE');
 if(!Number.isSafeInteger(maxDays) || maxDays<1 || maxDays>7)throw new RangeError('INVALID_ADVANCE_DAYS');
 if(contractDecisionRequired(source) && source.phaseContext.nextWorldDay<=lastDay(source))throw new RangeError('CONTRACT_DECISION_REQUIRED');
 const career=owned?source:measureEngineClone(source),progress=career.phaseContext as KboSeasonProgress,last=lastDay(career);
 if(!Number.isSafeInteger(progress.nextWorldDay) || progress.nextWorldDay<firstDay(career))throw new RangeError('INVALID_KBO_PROGRESS');
 if(progress.pendingGame && (progress.pendingGame.job.worldDay!==progress.nextWorldDay || progress.pendingGame.job.worldKey!==career.world.worldKey || progress.pendingGame.job.seasonKey!==career.world.seasonKey))throw new RangeError('PENDING_GAME_CONTEXT_CHANGED');
 const initialAdviceNotices=source.advice?.notices.length??0;let plateAppearances=0,completedInnings=0,daysClosed=0;
 const finish=(stopReason:KboProgressStop):KboProgressResult=>{career.revision++;return {career:refreshProCareerResultEvents(refreshCareerRepertoireEvents(refreshCareerSeasonGoals(career))),stopReason,plateAppearances,completedInnings,daysClosed};};
 // Regular-season close: T16 starter streaks settle once per season (107 §7), then the season review phase.
 const interruptHidden=(day:number)=>{const notice=raiseProHiddenTraitNotice(career,day,progress);if(!notice)return false;Object.assign(career,notice);return true;};
 const review=():KboProgressResult=>{career.traits=settleStarterSeasonTraits(career,last);if(interruptHidden(last))return finish('MAJOR_EVENT');career.phaseContext={phase:'SEASON_REVIEW'};return finish('SEASON_REVIEW');};
 let dateGames:ReturnType<typeof gamesOnDate>|undefined,pitchLearningSchedule:ScheduledGame[]|undefined,repairedFuturesDay:number|undefined;
 const unplayed=({game}:{game:ScheduledGame})=>!Object.hasOwn(career.records.games,game.simulationKey);
 while(plateAppearances<1000 && completedInnings<20 && daysClosed<maxDays){
  const day=progress.nextWorldDay;
  if(!progress.pendingGame&&interruptHidden(day-1))return finish('MAJOR_EVENT');
  if(day>last){return review();}
  dateGames??=gamesOnDate(career,day);
  if(!progress.pendingGame){
   if(career.sangmu?.emergency && schedulesOf(career).FUTURES.some(g=>g.homeTeamKey==='SANGMU' || g.awayTeamKey==='SANGMU'))career.sangmu=reconcileSangmuEmergency(career.world,career.sangmu,career.health,day);
   const next=dateGames.find(unplayed);
   if(next){
    // Every club, protagonist's included: the game context needs a healthy starter in each projected squad, not only the two playing.
    // Club registration and health stay fixed until day close. Keep this proof private to this invocation so saved pending games recheck on their next preparation.
    if(next.leagueKey==='FUTURES'&&repairedFuturesDay!==day){for(const t of career.world.clubs)repairKboFuturesGameDepth(career,t.id);repairedFuturesDay=day;}
    const world=projectKboCompetitionGameWorld(career.world,next.leagueKey,career.protagonistKey,career.sangmu);
    const context=measureEngine('gameContext',()=>buildKboGameContext(career,next.leagueKey,world));
    const reviewed=consumeCareerRoleReview(career,world,next.game,context);Object.assign(career,reviewed.career);
    const rested=prepareCareerAdviceGame(career,world,next.game,reviewed.context);progress.pendingGame={leagueKey:next.leagueKey,job:prepareSchoolCompetitionGame(world,career.records,next.game,rested.context),...(rested.restProof?{restProof:rested.restProof}:{})};
   }
  }
  if(progress.pendingGame){
   const pending=progress.pendingGame,scheduled=dateGames.find(({leagueKey,game})=>leagueKey===pending.leagueKey&&game.simulationKey===pending.job.game.input.simulationKey)?.game;
   if(!scheduled)throw new RangeError('PENDING_GAME_CONTEXT_CHANGED');
   const before=pending.job.game,job=advanceHighSchoolGame(pending.job,1000-plateAppearances,20-completedInnings);
   progress.pendingGame={...pending,job};
   plateAppearances+=job.game.playCursor-before.playCursor;completedInnings+=job.game.completedInnings-before.completedInnings;
   if(job.stopReason==='ENGINE_LIMIT')return finish('ENGINE_LIMIT');
   if(job.game.status!=='FINAL')return finish('CHUNK_LIMIT');
   const world=projectKboCompetitionGameWorld(career.world,pending.leagueKey,career.protagonistKey,career.sangmu);
   // The worker cloned the career at entry, so previous games belong to this isolated ledger.
   const committed=commitSchoolCompetitionGame(world,career.records,job,scheduled,true);
   // Merge only the books this game touched so another league's earlier XP is never rolled back (M2-AU condition 2).
   for(const key of Object.keys(job.game.pitchDevelopment!.players)){
    const member=career.sangmu?.members[key];
    if(member?.repertoire){member.repertoire=structuredClone(committed.world.repertoires[key]!);continue;}
    const temporary=career.sangmu?.emergency?.entries[key];
    if(temporary?.repertoire && temporary.released===null){temporary.repertoire=structuredClone(committed.world.repertoires[key]!);continue;}
    if(!Object.hasOwn(career.world.repertoires,key))throw new RangeError('UNREGISTERED_GAME_PITCHER');
    career.world.repertoires[key]=structuredClone(committed.world.repertoires[key]!);
   }
   career.records=committed.records;Object.assign(career,observeProCareerAwardGame(career,job.game));Object.assign(career,observeProCareerPositionAppearance(career,scheduled.simulationKey,job.game.input));if(pending.restProof)Object.assign(career,settleCareerAdviceRest(career,scheduled.simulationKey,pending.restProof.ordinaryStarter,pending.restProof.actualStarter));const duelRelations=settleRelationshipDirectDuels(career,scheduled.simulationKey);if(duelRelations)career.relationships=duelRelations;const pitcherFormation=formPitcherRivalFromGame(career,scheduled.simulationKey);if(pitcherFormation)Object.assign(career,pitcherFormation);progress.pendingGame=null;
   if(dateGames.some(unplayed))continue;
  }
  const {closed,serviceReturn}=measureEngine('dayClose',()=>{
   const result=closeKboCompetitionDay(career.world,schedulesOf(career),career.protagonistKey,career.records,career.health,career.days!,day,career.sangmu);
   career.world=result.world;career.health=result.health;career.days=result.days;if(result.sangmu)career.sangmu=result.sangmu;progress.nextWorldDay=day+1;daysClosed++;
   const settleLearning=registeredPitchLearningSettler({worldKey:career.world.worldKey,seasonKey:career.world.seasonKey,records:career.records,health:career.health,schedule:pitchLearningSchedule??=LEAGUES.flatMap(l=>schedulesOf(career)[l])});
   for(const [key,book]of Object.entries(career.world.repertoires))if(book.learning){
    const own=key===career.protagonistKey;
    career.world.repertoires[key]=settleLearning({playerKey:key,repertoire:book,scheduledGames:book.learning.registration?.scheduledGames??144,numerator:own?(career.difficulty==='SECRET_CHEAT'?15:5):career.difficulty==='REALISTIC'?6:5});
   }
   // Serving NPC books live outside club rosters, but use the same official registration receipts.
   for(const [key,member]of Object.entries(career.sangmu?.members??{}))if(member.repertoire?.learning){
    member.repertoire=settleLearning({playerKey:key,repertoire:member.repertoire,scheduledGames:member.repertoire.learning.registration?.scheduledGames??144,numerator:career.difficulty==='REALISTIC'?6:5});
   }
   const serviceReturn=closeKboMilitaryCalendarDay(career,day,progress);closeKboNpcMilitaryCalendarDay(career,day);
   settleKboServicePayrollDay(career,day);Object.assign(career,settleKboPersonalPayrollDay(career,day));settleKboReturnedTeamReunions(career,day);settleKboAiTeamReunions(career,day);settleKboNpcMilitaryPayrollDay(career,day);settleKboReturnConditionDay(career,day);settleKboOpponentReunions(career,day);settleKboArmyTeamReunions(career,day);
   career.traits=refreshCareerTraits(career,day,LEAGUES);Object.assign(career,refreshProCareerAdvice(career,day));Object.assign(career,refreshProCareerAwards(career,day,{[career.protagonistKey]:String(Number(career.amateurHistory.world.seasonKey)+1)}));
   return {closed:result,serviceReturn};
  });
  dateGames=undefined;
  // 14 order: call-up/demotion review before style/training windows.
  // Review snapshots clone the phase. Keep the worker's live cursor unless an event takes ownership.
  const aiMoves=progress.nextWorldDay>last?null:reviewKboAiRosters(career);if(aiMoves)Object.assign(career,aiMoves,{phaseContext:progress});
  if(serviceReturn)return finish('MAJOR_EVENT');
  if(progress.nextWorldDay<=last && contractDecisionRequired(career))return finish('CONTRACT_DECISION_REQUIRED');
  const callup=progress.nextWorldDay>last?null:reviewKboCallup(career,day,progress);
  if(callup){
   Object.assign(career,callup);
   if(career.phaseContext.phase==='EVENT_DECISION')return finish('MAJOR_EVENT');
   career.phaseContext=progress;
  }
  const windowEvent=progress.nextWorldDay>last?null:raiseKboWindowEvent(career,day,progress);
  if(windowEvent){Object.assign(career,windowEvent);return finish('MAJOR_EVENT');}
  if(interruptHidden(day)||(career.advice?.notices.length??0)>initialAdviceNotices)return finish('MAJOR_EVENT');
  // Like school careers, a change to my own player's health stops progress so the player can react before the next day.
  if(closed.result.injured.includes(career.protagonistKey) || closed.result.recovered.includes(career.protagonistKey)){
   if(progress.nextWorldDay>last){return review();}
   return finish('HEALTH_CHANGE');
  }
 }
 if(progress.nextWorldDay>last && !progress.pendingGame){return review();}
 return finish(daysClosed>=maxDays?'DAY_CLOSED':'CHUNK_LIMIT');
}
