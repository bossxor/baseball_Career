import { measureEngine } from './engine-timing.js';
import {settleUsOpponentReunions} from './us-reunion-events.js';
import {observeProCareerAwardGame,refreshProCareerAwards} from './pro-career-awards.js';
import {refreshProCareerResultEvents} from './pro-career-results.js';
import {refreshCareerRepertoireEvents} from './repertoire-events.js';
import {careerBattingApproaches} from './repertoire-events.js';
import {prepareCareerAdviceGame,careerPositionFits,refreshProCareerAdvice,settleCareerAdviceRest,observeProCareerPositionAppearance} from './pro-career-advice.js';
import {settleAgentFee,consumeCareerRoleReview,careerIncomeView} from './career-agent.js';
import {assertUsMilitaryPlayable,recordUsMilitaryClosedDay,usMilitaryReturnConditionMultiplier} from './us-military-plan.js';
import {confirmUsMilitaryPreseasonPlan} from './us-preseason.js';
import {publishUsMilitarySeasonSchedule} from './us-schedule.js';
import {formPitcherRivalFromGame} from './pitcher-rival.js';
import {raiseProHiddenTraitNotice} from './pro-trait-notices.js';
import {settleRelationshipDirectDuels} from './relationships.js';
import {queueUsMajorDebut} from './us-debut.js';
import {refreshCareerSeasonGoals} from './season-goals.js';
import type {UsPostseasonPhase} from './us-postseason-progress.js';
import {registeredPitchLearningSettler,registerPitchLearning,registerPitchLearningCalendar} from './pitch-learning-progress.js';
import {pendingUsMinorOptionReview,reviewUsLevel,settleUsMinorOptions} from './us-levels.js';
import type {UsLevelReview,UsLevelMove} from './us-levels.js';
import {raiseUsWindowEvent} from './us-windows.js';
import {prepareUsRosters} from './us-roster-repair.js';
import type {UsEmergencyRegistry} from './us-roster-repair.js';
import type {UsCareer} from './us-career-entry.js';
import {assertUsCareerRevision} from './us-career-entry.js';
import {assertUsSeasonSchedule,assertUsSeasonScheduleChecked} from './us-schedule.js';
import type {UsLevel} from './us-world.js';
import type {DevelopmentPlayer} from './player.js';
import type {ScheduledGame} from './schedule.js';
import type {HighSchoolGameJob,CompetitionGameWorld,HighSchoolGameContext} from './high-school-game.js';
import {prepareSchoolCompetitionGame,advanceHighSchoolGame,commitSchoolCompetitionGame} from './high-school-game.js';
import {recordTotals} from './records.js';
import type {RecordLedger} from './records.js';
import {canonicalJson} from './game.js';
import {canonicalSeal} from './canonical-seal.js';
import {appearanceFatigue} from './lineup.js';
import {planEmergencyRoster} from './emergency-roster.js';
import {settleTeamGamesHealth} from './health.js';
import type {HealthGame} from './health.js';
import {refreshCareerTraits,settleStarterSeasonTraits} from './high-school-traits.js';
import type {BattingLine} from './types.js';

export const US_LEVELS:readonly UsLevel[]=['ROOKIE','A','AA','AAA','MLB'];
export interface UsPendingGame {level:UsLevel;job:HighSchoolGameJob;restProof?:{ordinaryStarter:string;actualStarter:string}}
export interface UsProgress {phase:'SEASON_PROGRESS';nextWorldDay:number;pendingGame:UsPendingGame|null}
export type UsPhase={phase:'PRESEASON_SETUP'}|UsProgress|{phase:'SEASON_REVIEW'}|{phase:'EVENT_DECISION';eventKey:string;resume:UsProgress|UsPostseasonPhase|{phase:'SEASON_REVIEW'}}|UsPostseasonPhase|import('./us-national.js').UsNationalPhase|{phase:'RETIRE_CONFIRM';eventKey:string}|{phase:'ARCHIVED'};
export interface UsClosedDay {day:number;evidence:string;level:UsLevel;appearances:number;rehabilitating:boolean;injured:string[];recovered:string[]}
export interface UsSeasonState {
 militaryService?:{programId:string};
 receiptKey:string;firstDay:number;lastDay:number;openingPlayers:Record<string,DevelopmentPlayer>;openingInjuries:string[];
 days:UsClosedDay[];paidUsd:number;payroll:readonly {day:number;amount:number;entryKey:string}[];
 firstAppearance:Partial<Record<UsLevel,{gameKey:string;day:number}>>;planChanges?:{effectiveDay:number;focus:string[];archetype:string}[];levelReviews?:UsLevelReview[];levelMoves?:UsLevelMove[];protectedRoster?:Record<string,string[]>;options?:Record<string,{used:number;seasons:string[];minorGames:number;lastCountedDay?:number;consent?:'STAY'|'FA'}>;majorActivation?:{contractKey:string;fromContractKey:string;effectiveDay:number;annualSalaryUsd:800000;reservedAdditionalUsd:number};growthFinalized?:{receiptKey:string;npcs:Record<string,{budgetUnits:number;gainedUnits:number;agingLossUnits:number}>};rosterPreparedDays?:number[];emergency?:UsEmergencyRegistry;
}
export type UsProgressStop='CHUNK_LIMIT'|'ENGINE_LIMIT'|'DAY_CLOSED'|'HEALTH_CHANGE'|'SEASON_REVIEW'|'ROSTER_DECISION_REQUIRED'|'MAJOR_EVENT'|'SERVICE_BLOCK_COMPLETE';
export interface UsProgressResult {career:UsCareer;stopReason:UsProgressStop;plateAppearances:number;completedInnings:number;daysClosed:number;rosterIssue?:{level:UsLevel;clubId:string;hitters:number;pitchers:number}}
const allGames=(c:UsCareer)=>US_LEVELS.flatMap(l=>c.seasonSchedule!.leagues[l]);
export function assertUsSeason(c:UsCareer,revision:number){
 return measureEngine('validation',()=>{
  assertUsCareerRevision(c,revision);assertUsSeasonScheduleChecked(c);if(![2,3,4].includes(c.schemaVersion) || !c.season || !c.seasonSchedule)throw new RangeError('US_SEASON_NOT_READY');const a=c.season;if(a.receiptKey!==JSON.stringify(['us-regular-season',c.seasonSchedule.receiptKey]) || !Number.isSafeInteger(a.firstDay) || !Number.isSafeInteger(a.lastDay) || a.firstDay>a.lastDay || a.days.some((d,i)=>d.day!==a.firstDay+i) || new Set(a.payroll.map(p=>p.entryKey)).size!==a.payroll.length || a.paidUsd!==a.payroll.reduce((n,p)=>n+p.amount,0))throw new RangeError('INVALID_US_SEASON');
  if(a.payroll.length!==a.days.length || a.paidUsd!==usSalaryEntitlement(c,a.days.length) || a.payroll.some((p,i)=>p.day!==a.firstDay+i || p.entryKey!==JSON.stringify(['us-salary',salaryContractKey(c,p.day),c.world.seasonKey,p.day]) || p.amount!==usSalaryEntitlement(c,i+1)-usSalaryEntitlement(c,i)))throw new RangeError('INVALID_US_PAYROLL');
  const salary=c.income.filter(e=>e.kind==='SALARY' && e.seasonKey===c.world.seasonKey);if(canonicalJson(salary)!==canonicalJson(a.payroll.map(p=>({...p,kind:'SALARY',currency:'USD',seasonKey:c.world.seasonKey}))))throw new RangeError('INVALID_US_PAYROLL');
 });
}
export function salaryContractKey(c:UsCareer,day:number):string {
 const service=c.military.service,returnDay=service?.returnOption?.effectiveWorldDay;
 if(c.season?.militaryService&&returnDay!==undefined&&day<returnDay)return service!.sourceContract!.contractKey;
 const m=c.season?.majorActivation;
 return m?(day>=m.effectiveDay?m.contractKey:m.fromContractKey):c.contract.contractKey;
}
export function usSalaryEntitlement(c:UsCareer,closedDays:number):number {const s=c.season!,span=s.lastDay-s.firstDay+1;if(!Number.isSafeInteger(closedDays)||closedDays<0||closedDays>span)throw new RangeError('INVALID_US_PAYROLL_DAYS');if(s.militaryService){const program=c.military.service;if(program?.version!==2||s.militaryService.programId!==program.programId)throw new RangeError('INVALID_US_SERVICE_SEASON');const effective=program.returnOption?.status==='CONFIRMED'?program.returnOption.effectiveWorldDay:undefined;if(effective===undefined)return 0;const games=allGames(c),first=Math.min(...games.map(g=>g.worldDay)),last=Math.max(...games.map(g=>g.worldDay)),through=Math.min(last,s.firstDay+closedDays-1),start=Math.max(first,effective),days=Math.max(0,through-start+1),m=s.majorActivation,minorDays=m?Math.max(0,Math.min(through,m.effectiveDay-1)-start+1):days,minor=m?program.returnContract!.annualSalaryUsd:c.contract.annualSalaryUsd;return Math.min(c.contract.remainingGuaranteedUsd??Number.MAX_SAFE_INTEGER,Math.floor((minor*minorDays+(m?m.annualSalaryUsd:minor)*(days-minorDays))/(last-first+1)));}const m=s.majorActivation,minor=m?(c.minorRenewal?.contract.annualSalaryUsd??c.kboTransfer?.origin?.contract.annualSalaryUsd??c.amateurHistory.usRecruitment!.program.signing!.contract.annualSalaryUsd):c.contract.annualSalaryUsd,minorDays=m?Math.min(closedDays,m.effectiveDay-s.firstDay):closedDays;return Math.min(c.contract.remainingGuaranteedUsd??Number.MAX_SAFE_INTEGER,Math.floor((minor*minorDays+(m?m.annualSalaryUsd:minor)*(closedDays-minorDays))/span));}
/** Reserve only the difference between the same season's two cumulative salary entitlements. */
export function usMajorCallupAdditionalUsd(c:UsCareer,effectiveDay:number):number {
 const s=c.season!,span=s.lastDay-s.firstDay+1,contractKey=JSON.stringify(['us-major-entry',c.contract.contractKey,c.world.seasonKey]);
 const promoted:UsCareer={...c,contract:{...c.contract,type:'US_MAJOR',annualSalaryUsd:800000},season:{...s,majorActivation:{contractKey,fromContractKey:c.contract.contractKey,effectiveDay,annualSalaryUsd:800000,reservedAdditionalUsd:0}}};
 const baseSeason={...s};delete baseSeason.majorActivation;
 return usSalaryEntitlement(promoted,span)-usSalaryEntitlement({...c,season:baseSeason},span);
}
export function startUsRegularSeason(c:UsCareer,revision:number):UsCareer {assertUsMilitaryPlayable(c);return startUsRegularSeasonOwned(c,revision,false);}
function startUsRegularSeasonOwned(c:UsCareer,revision:number,military:boolean):UsCareer {
 assertUsSeasonSchedule(c);assertUsCareerRevision(c,revision);if(c.phaseContext.phase!=='PRESEASON_SETUP' || c.season || !c.preseasonPlan || (c.campNotices??[]).some(e=>e.status==='OPEN'))throw new RangeError('US_SEASON_NOT_READY');
 const previous=c.majorYears?.at(-1)?.season??c.minorYears?.at(-1)?.season;
 const next:UsCareer={...c,world:{...c.world,repertoires:{...c.world.repertoires}}},games=allGames(c),firstDay=military?c.world.calendar.growthDays[0]!:Math.min(...games.map(g=>g.worldDay)),lastDay=military?c.world.calendar.growthDays.at(-1)!:Math.max(...games.map(g=>g.worldDay));next.schemaVersion=c.schemaVersion===1?2:c.schemaVersion;next.season={receiptKey:JSON.stringify(['us-regular-season',c.seasonSchedule!.receiptKey]),firstDay,lastDay,openingPlayers:structuredClone(c.world.players),openingInjuries:Object.keys(c.health.injuries).sort(),days:[],paidUsd:0,payroll:[],firstAppearance:{},protectedRoster:Object.fromEntries(c.world.organizations.map(o=>[o.id,[...new Set([...o.levels.MLB,...(c.contract.type==='US_MAJOR'&&o.id===c.protagonistOrganizationId?[c.protagonistKey]:[]),...(previous?.protectedRoster?.[o.id]??[]).filter(k=>[...Object.values(o.levels).flat(),...(c.world.reserves?.[o.id]??[])].includes(k))])].slice(0,40)])),options:Object.fromEntries(Object.entries(previous?.options??{}).filter(([key])=>Object.hasOwn(c.world.players,key)).map(([key,o])=>[key,{used:o.used,seasons:[...o.seasons],minorGames:0}]))};for(const org of next.world.organizations)for(const level of US_LEVELS)for(const key of org.levels[level]){const book=next.world.repertoires[key];if(!book?.learning)continue;const planned=next.seasonSchedule!.leagues[level].filter(g=>g.homeTeamKey===org.id||g.awayTeamKey===org.id);next.world.repertoires[key]=registerPitchLearningCalendar(registerPitchLearning(book,next.world.worldKey,key,planned.length,book.learning.registration?.openingInjured??Object.hasOwn(next.health.injuries,key)),planned);}if(military)next.season.militaryService={programId:c.military.service!.programId};next.phaseContext={phase:'SEASON_PROGRESS',nextWorldDay:firstDay,pendingGame:null};next.revision++;return next;
}
/** Only the two clubs involved in this game enter its immutable snapshot. */
export function usCompetitionGameWorld(c:UsCareer,level:UsLevel,game:ScheduledGame):CompetitionGameWorld {
 const schools=c.world.organizations.filter(o=>o.id===game.homeTeamKey || o.id===game.awayTeamKey).map(o=>({id:o.id,name:o.name,roster:[...o.levels[level]]}));if(schools.length!==2 || game.leagueKey!==level || game.seasonKey!==c.world.seasonKey)throw new RangeError('INVALID_US_GAME_WORLD');const keys=new Set(schools.flatMap(s=>s.roster));return {worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,seed:c.world.seed,protagonistKey:c.protagonistKey,leagueKey:level,schools,players:Object.fromEntries([...keys].map(k=>[k,c.world.players[k]!])),repertoires:Object.fromEntries([...keys].filter(k=>c.world.players[k]!.kind==='PITCHER').map(k=>[k,c.world.repertoires[k]!]))};
}
export function usGameContext(c:UsCareer,w:CompetitionGameWorld):HighSchoolGameContext {
 if(!w.leagueKey)throw new RangeError('INVALID_RECORD_FILTER');
 const scope={seasonKey:c.world.seasonKey,leagueKey:w.leagueKey,phase:'REGULAR' as const};
 const leagueGames=Object.entries(c.records.games).filter(([,g])=>g.scope.seasonKey===scope.seasonKey&&g.scope.leagueKey===scope.leagueKey);
 const clubs=new Set(w.schools.map(s=>s.id)),pitchers=new Set(Object.keys(w.repertoires));
 const recentPitchingOuts:Record<string,number>=Object.create(null);
 for(const [,game] of leagueGames){
  if(game.scope.phase!==scope.phase||!Object.keys(game.teams).some(key=>clubs.has(key))&&!Object.keys(game.pitching).some(key=>pitchers.has(key)))continue;
  for(const [key,line] of Object.entries(game.pitching)){
   const outs=(recentPitchingOuts[key]??0)+line.outs;
   if(!Number.isSafeInteger(outs)||outs<0)throw new RangeError('INVALID_RECORD_SUM');
   recentPitchingOuts[key]=outs;
  }
 }
 const starters:Record<string,string>={},recentBatting:Record<string,BattingLine>={};
 for(const club of w.schools){
  const healthy=club.roster.filter(k=>w.players[k]!.kind==='PITCHER'&&!Object.hasOwn(c.health.injuries,k)).sort();
  const rotation=healthy.filter(k=>w.players[k]!.position==='SP'),pool=rotation.length?rotation:healthy;
  if(!pool.length)throw new RangeError('NO_HEALTHY_US_PITCHER');
  const games=leagueGames.map(([,g])=>g).filter(g=>Object.hasOwn(g.teams,club.id)).sort((a,b)=>a.worldDay-b.worldDay);
  starters[club.id]=pool[games.length%pool.length]!;
  const boundary=Math.floor(games.length/20)*20;
  const block=new Set(games.slice(Math.max(0,boundary-20),boundary).map(g=>g.gameKey));
  if(block.size){
   const totals=recordTotals({...c.records,games:Object.fromEntries(leagueGames.filter(([key])=>block.has(key)))},scope);
   for(const key of club.roster)if(totals.batting[key])recentBatting[key]=totals.batting[key]!;
  }
 }
 const returnCondition=Object.hasOwn(w.players,c.protagonistKey)?usMilitaryReturnConditionMultiplier(c):1;
 return {...(returnCondition===1?{}:{conditionMultipliers:{[c.protagonistKey]:returnCondition}}),difficulty:c.difficulty,unavailableKeys:Object.keys(c.health.injuries).filter(k=>Object.hasOwn(w.players,k)),starters,recentBatting,recentPitchingOuts:{...recentPitchingOuts},traits:c.traits?.owned??{},approaches:careerBattingApproaches(c),positionFits:careerPositionFits(c)};
}
function gamesOnDate(c:UsCareer,day:number){
 return US_LEVELS.flatMap(level=>c.seasonSchedule!.leagues[level].filter(g=>g.worldDay===day).map(game=>({level,game})));
}
/** Common calendar payroll: cumulative integer entitlement, paid once at each fully closed date. */
export function settleUsSalaryDay(c:UsCareer,day:number){const s=c.season;if(!s||!Number.isSafeInteger(day)||day<s.firstDay||day>s.lastDay||s.days.at(-1)?.day!==day)throw new RangeError('INVALID_US_SALARY_DAY');const key=JSON.stringify(['us-salary',salaryContractKey(c,day),c.world.seasonKey,day]),old=s.payroll.find(p=>p.day===day);if(old){if(s.payroll.at(-1)!==old||old.entryKey!==key||s.paidUsd!==usSalaryEntitlement(c,day-s.firstDay+1)||!c.income.some(e=>e.entryKey===key&&e.kind==='SALARY'&&e.amount===old.amount))throw new RangeError('INVALID_US_PAYROLL');return;}if(day!==s.firstDay+s.payroll.length||s.days.length!==s.payroll.length+1||s.paidUsd!==usSalaryEntitlement(c,s.payroll.length)||c.income.some(e=>e.entryKey===key))throw new RangeError('INVALID_US_PAYROLL');const amount=usSalaryEntitlement(c,day-s.firstDay+1)-s.paidUsd,entryKey=JSON.stringify(['us-salary',salaryContractKey(c,day),c.world.seasonKey,day]);s.paidUsd+=amount;s.payroll=[...s.payroll,{day,amount,entryKey}];c.income=[...c.income,{entryKey,currency:'USD',amount,kind:'SALARY',seasonKey:c.world.seasonKey,day}];if(c.agents)c.agents=settleAgentFee(c,{entryKey,currency:'USD',gross:amount,kind:'SALARY',seasonKey:c.world.seasonKey,worldDay:day}).career.agents!;}
function closeDay(c:UsCareer,day:number,military=false){
 const season=c.season!,schedule=allGames(c),scheduled=schedule.filter(g=>g.worldDay===day),games=scheduled.map(g=>{const r=c.records.games[g.simulationKey];if(!r || r.scope.seasonKey!==c.world.seasonKey || r.scope.leagueKey!==g.leagueKey || r.scope.phase!=='REGULAR' || r.worldDay!==day || !Object.hasOwn(r.teams,g.homeTeamKey) || !Object.hasOwn(r.teams,g.awayTeamKey))throw new RangeError('US_DAY_GAMES_NOT_FINAL');return r;}),played=new Map<string,'HITTER'|'STARTER'|'RELIEF'>();
 for(const g of games){for(const k of Object.keys(g.batting)){if(played.has(k))throw new RangeError('DOUBLE_BOOKED_US_PLAYER');played.set(k,'HITTER');}for(const [k,p]of Object.entries(g.pitching)){if(played.has(k))throw new RangeError('DOUBLE_BOOKED_US_PLAYER');played.set(k,p.starts?'STARTER':'RELIEF');}}
 const rehabilitating=Object.hasOwn(c.health.injuries,c.protagonistKey),level=c.registration.level,key=c.protagonistKey,mine=games.filter(g=>Object.hasOwn(g.batting,key)||Object.hasOwn(g.pitching,key));if(mine.length>1)throw new RangeError('DOUBLE_BOOKED_US_PLAYER');
 for(const k of Object.keys(c.world.players))c.world.players[k]=appearanceFatigue(c.world.players[k]!,played.get(k)??'NONE');
 const healthGames:HealthGame[]=[];
 for(const g of scheduled)for(const id of [g.awayTeamKey,g.homeTeamKey].sort()){
  const active=c.world.organizations.find(o=>o.id===id)!.levels[g.leagueKey as UsLevel];
  const reserve=Object.values(season.emergency?.entries??{}).filter(e=>e.clubId===id&&e.level===g.leagueKey&&e.releasedDay===null).map(e=>e.replacedKey);
  const roster=[...active,...reserve];
  healthGames.push({gameKey:g.simulationKey,teamKey:g.leagueKey+':'+id,seasonKey:c.world.seasonKey,day,roster,
   appearances:roster.filter(k=>played.has(k)).map(playerKey=>({playerKey,riskFatigue:c.world.players[playerKey]!.fatigue}))});
 }
 const {ledger,result:{injured,recovered}}=settleTeamGamesHealth(c.health,healthGames);
 c.health=ledger;
 const appearances=mine.reduce((n,g)=>n+(c.world.players[key]!.kind==='HITTER'?(g.batting[key]?.PA??0):(g.pitching[key]?.outs??0)),0);
 /* ponytail: service days keep game keys only; the rows already live in records. Full-row commitment doubled a service year past V8 string limits. */
 season.days.push({day,evidence:military?canonicalJson(games.map(g=>g.gameKey)):canonicalSeal(games),level,appearances,rehabilitating,injured:injured.sort(),recovered:recovered.sort()});
 settleUsSalaryDay(c,day);
 settleUsOpponentReunions(c,day);
 const settleLearning=registeredPitchLearningSettler({worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,records:c.records,health:c.health,schedule});
 for(const [playerKey,book] of Object.entries(c.world.repertoires)){
  if(!book.learning)continue;
  const meta=book.learning.registration,own=playerKey===c.protagonistKey;
  c.world.repertoires[playerKey]=settleLearning({playerKey,repertoire:book,scheduledGames:meta?.scheduledGames??100,numerator:own?(c.difficulty==='SECRET_CHEAT'?15:5):c.difficulty==='REALISTIC'?6:5});
 }
 c.traits=refreshCareerTraits(c,day,US_LEVELS);
 Object.assign(c,refreshProCareerAdvice(c,day));
 Object.assign(c,refreshProCareerAwards(c,day,{[c.protagonistKey]:String(Number(c.amateurHistory.world.seasonKey)+1)}));
 return {injured,recovered};
}
/** Same chain of engine advances an API span loop makes (continue while CHUNK_LIMIT/DAY_CLOSED, season in progress, days<dayBudget, while the caller permits continuation), but the full career validation runs once at entry and once at exit;
 * between steps the state is the engine's own just-validated output. Results equal repeated advanceUsCareer calls. */
export function advanceUsCareerRun(c:UsCareer,revision:number,dayBudget:number,shouldContinue:()=>boolean=()=>true):UsProgressResult {
 assertUsMilitaryPlayable(c);if(!Number.isSafeInteger(dayBudget)||dayBudget<1)throw new RangeError('INVALID_ADVANCE_DAYS');
 let r=advanceUsCareerOwned(c,revision,Math.min(7,dayBudget),false),days=r.daysClosed,plateAppearances=r.plateAppearances,completedInnings=r.completedInnings;
 while((r.stopReason==='CHUNK_LIMIT'||r.stopReason==='DAY_CLOSED')&&r.career.phaseContext.phase==='SEASON_PROGRESS'&&days<dayBudget&&shouldContinue()){r=advanceUsCareerOwned(r.career,r.career.revision,Math.min(7,dayBudget-days),false,true);days+=r.daysClosed;plateAppearances+=r.plateAppearances;completedInnings+=r.completedInnings;}
 assertUsSeason(r.career,r.career.revision);return {...r,daysClosed:days,plateAppearances,completedInnings};
}
/** Bounded shared-date worker. Nothing from an unfinished game is published to official records. */
export function advanceUsCareer(c:UsCareer,revision:number,maxDays=1):UsProgressResult {assertUsMilitaryPlayable(c);return advanceUsCareerOwned(c,revision,maxDays,false);}
export function advanceUsMilitaryWorld(c:UsCareer,revision:number,maxDays=1):UsProgressResult {
 if(!( ['FROZEN_SERVICE','TERMINATED_SERVICE'].includes(c.military.status)||c.military.status==='COMPLETED'&&(c.military.service?.returnOption?.status==='OPEN'||c.military.service?.returnOffer?.status==='OPEN'))||c.military.service?.version!==2||c.season?.militaryService?.programId!==c.military.service.programId)throw new RangeError('US_MILITARY_SERVICE_NOT_ACTIVE');
 return advanceUsCareerOwned(c,revision,maxDays,true);
}
export function startUsMilitaryWorld(c:UsCareer,revision:number):UsCareer {
 assertUsCareerRevision(c,revision);if(!['FROZEN_SERVICE','TERMINATED_SERVICE'].includes(c.military.status)||c.military.service?.version!==2)throw new RangeError('US_MILITARY_SERVICE_NOT_ACTIVE');
 const planned=confirmUsMilitaryPreseasonPlan(c,revision),scheduled=publishUsMilitarySeasonSchedule(planned,planned.revision);return startUsRegularSeasonOwned(scheduled,scheduled.revision,true);
}
function advanceUsCareerOwned(c:UsCareer,revision:number,maxDays:number,military:boolean,trusted=false):UsProgressResult {
 if(trusted){if(c.revision!==revision)throw new RangeError('STALE_US_CAREER_REVISION');}else assertUsSeason(c,revision);if(!military&&pendingUsMinorOptionReview(c))throw new RangeError('US_OPTION_DECISION_REQUIRED');if(c.phaseContext.phase!=='SEASON_PROGRESS')throw new RangeError('INVALID_CAREER_PHASE');if(!Number.isSafeInteger(maxDays)||maxDays<1||maxDays>7)throw new RangeError('INVALID_ADVANCE_DAYS');const next=measureEngine('clone',()=>cloneUsCareerForGames(c)),phase=next.phaseContext as UsProgress,s=next.season!;
 if(phase.nextWorldDay!==(s.days.at(-1)?.day??s.firstDay-1)+1 || phase.pendingGame && (phase.pendingGame.job.worldDay!==phase.nextWorldDay || phase.pendingGame.job.worldKey!==next.world.worldKey || phase.pendingGame.job.seasonKey!==next.world.seasonKey))throw new RangeError('INVALID_US_PROGRESS');
 const initialAdviceNotices=c.advice?.notices.length??0;let plateAppearances=0,completedInnings=0,daysClosed=0;const finish=(stopReason:UsProgressStop,rosterIssue?:UsProgressResult['rosterIssue'])=>{next.revision++;return {career:refreshProCareerResultEvents(refreshCareerRepertoireEvents(refreshCareerSeasonGoals(next))),stopReason,plateAppearances,completedInnings,daysClosed,...(rosterIssue?{rosterIssue}:{})};};
 const interruptHidden=(day:number)=>{if(military)return false;const notice=raiseProHiddenTraitNotice(next,day,phase);if(!notice)return false;Object.assign(next,notice);return true;};
 const review=()=>{if(military){next.phaseContext={phase:'SEASON_REVIEW'};return finish('SEASON_REVIEW');}next.traits=settleStarterSeasonTraits(next,s.lastDay);if(interruptHidden(s.lastDay))return finish('MAJOR_EVENT');next.phaseContext={phase:'SEASON_REVIEW'};return finish('SEASON_REVIEW');};
 let dateRecords:RecordLedger|undefined, dateGames:ReturnType<typeof gamesOnDate>|undefined,recordGames:RecordLedger['games']|undefined;
 const unplayed=({game}:{game:ScheduledGame})=>!Object.hasOwn(next.records.games,game.simulationKey);
 while(plateAppearances<1000 && completedInnings<20 && daysClosed<maxDays){const day=phase.nextWorldDay;if(!phase.pendingGame&&interruptHidden(day-1))return finish('MAJOR_EVENT');if(day>s.lastDay){return review();}
 dateGames??=gamesOnDate(next,day);
 if(!phase.pendingGame){if(!(s.rosterPreparedDays??[]).includes(day)){prepareUsRosters(next,day);s.rosterPreparedDays=[...(s.rosterPreparedDays??[]),day];}const q=dateGames.find(unplayed);if(q){const world=usCompetitionGameWorld(next,q.level,q.game);for(const club of world.schools){const p=planEmergencyRoster(club.roster.map(k=>({player:world.players[k]!,available:!Object.hasOwn(next.health.injuries,k),temporary:false})));if(p.requiredHitters||p.requiredPitchers)return finish('ROSTER_DECISION_REQUIRED',{level:q.level,clubId:club.id,hitters:p.requiredHitters,pitchers:p.requiredPitchers});}const reviewed=military?{career:next,context:usGameContext(next,world)}:consumeCareerRoleReview(next,world,q.game,usGameContext(next,world));if(reviewed.career.agents)next.agents=reviewed.career.agents;const rested=prepareCareerAdviceGame(next,world,q.game,reviewed.context);phase.pendingGame={level:q.level,job:prepareSchoolCompetitionGame(world,next.records,q.game,rested.context),...(rested.restProof?{restProof:rested.restProof}:{})};}}
 if(phase.pendingGame){
  const pending=phase.pendingGame,game=next.seasonSchedule!.leagues[pending.level].find(g=>g.simulationKey===pending.job.game.input.simulationKey && g.worldDay===day);
  if(!game)throw new RangeError('US_PENDING_GAME_CHANGED');
  const before=pending.job.game,job=advanceHighSchoolGame(pending.job,1000-plateAppearances,20-completedInnings);
  phase.pendingGame={...pending,job};
  plateAppearances+=job.game.playCursor-before.playCursor;completedInnings+=job.game.completedInnings-before.completedInnings;
  if(job.stopReason==='ENGINE_LIMIT')return finish('ENGINE_LIMIT');
  if(job.game.status!=='FINAL')return finish('CHUNK_LIMIT');
  const world=usCompetitionGameWorld(next,pending.level,game);
  // Retain every league on the active date so record commit can still reject double-booked players.
  dateRecords??={...next.records,games:Object.fromEntries(Object.entries(next.records.games).filter(([,r])=>r.worldDay===day && r.scope.seasonKey===next.world.seasonKey))};
  const done=commitSchoolCompetitionGame(world,dateRecords,job,game,true);
  dateRecords=done.records;
  for(const k of Object.keys(job.game.pitchDevelopment!.players))next.world.repertoires[k]=done.world.repertoires[k]!;
  next.records=measureEngine('clone',()=>{
   // The date ledger has already checked collisions across leagues. Publish only its new row.
   recordGames??={...next.records.games};
   Object.defineProperty(recordGames,game.simulationKey,{value:done.records.games[game.simulationKey]!,writable:true,enumerable:true,configurable:true});
   return {revision:done.records.revision,games:recordGames};
  });
  Object.assign(next,observeProCareerAwardGame(next,job.game));
  Object.assign(next,observeProCareerPositionAppearance(next,game.simulationKey,job.game.input));
  if(pending.restProof)Object.assign(next,settleCareerAdviceRest(next,game.simulationKey,pending.restProof.ordinaryStarter,pending.restProof.actualStarter));
  const duelRelations=settleRelationshipDirectDuels(next,game.simulationKey);
  if(duelRelations)next.relationships=duelRelations;
  const pitcherFormation=formPitcherRivalFromGame(next,game.simulationKey);
  if(pitcherFormation)Object.assign(next,pitcherFormation);
  phase.pendingGame=null;
  const row=next.records.games[game.simulationKey]!;
  if(!s.firstAppearance[pending.level] && ((row.batting[next.protagonistKey]?.PA??0)+(row.pitching[next.protagonistKey]?.BF??0)>0))s.firstAppearance[pending.level]={gameKey:game.simulationKey,day};
  if(pending.level==='MLB')queueUsMajorDebut(next,game.simulationKey);
  if(dateGames.some(unplayed))continue;
 }
 dateRecords=undefined;dateGames=undefined;
 const closed=measureEngine('dayClose',()=>closeDay(next,day,military));phase.nextWorldDay++;daysClosed++;if(military){const before=next.military.service!.completedBlocks;recordUsMilitaryClosedDay(next,day);if(next.military.service!.completedBlocks!==before)return finish('SERVICE_BLOCK_COMPLETE');if(next.military.status==='COMPLETED'&&next.military.service!.returnOption?.status!=='OPEN'&&next.military.service!.returnOffer?.status!=='OPEN')return finish('DAY_CLOSED');continue;}if(phase.nextWorldDay<=s.lastDay){settleUsMinorOptions(next,day);const move=reviewUsLevel(next,day,phase);if(move){s.levelReviews=move.season!.levelReviews!;if(move.season!.protectedRoster)s.protectedRoster=move.season!.protectedRoster;if(move.phaseContext.phase==='EVENT_DECISION'){next.events=move.events;next.phaseContext=move.phaseContext;return finish('MAJOR_EVENT');}if(pendingUsMinorOptionReview(next))return finish('MAJOR_EVENT');}const window=raiseUsWindowEvent(next,day,phase);if(window){Object.assign(next,window);return finish('MAJOR_EVENT');}}if(interruptHidden(day)||(next.advice?.notices.length??0)>initialAdviceNotices)return finish('MAJOR_EVENT');if(closed.injured.includes(next.protagonistKey)||closed.recovered.includes(next.protagonistKey))return finish('HEALTH_CHANGE');
 }
 if(phase.nextWorldDay>s.lastDay&&!phase.pendingGame){return review();}return finish(daysClosed>=maxDays?'DAY_CLOSED':'CHUNK_LIMIT');
}
export function usSeasonView(c:UsCareer){assertUsSeason(c,c.revision);return {...(c.agents?{income:careerIncomeView(c)}:{}),phase:c.phaseContext.phase,seasonKey:c.world.seasonKey,level:c.registration.level,closedDays:c.season!.days.length,salaryPaidUsd:c.season!.paidUsd,firstAppearances:structuredClone(c.season!.firstAppearance),nextDay:c.phaseContext.phase==='SEASON_PROGRESS'?c.phaseContext.nextWorldDay:null};}

/** Shared worker draft: historical records and year archives are immutable and never deep-copied per game. */
export function cloneUsCareerForGames(c:UsCareer):UsCareer {return {...c,military:{...c.military,...(c.military.service?{service:{...c.military.service,...(c.military.service.returnOption?{returnOption:{...c.military.service.returnOption}}:{}),...(c.military.service.returnOffer?{returnOffer:{...c.military.service.returnOffer}}:{})}}:{})},world:{...c.world,players:{...c.world.players},repertoires:{...c.world.repertoires},organizations:structuredClone(c.world.organizations),rng:structuredClone(c.world.rng),...(c.world.reserves?{reserves:structuredClone(c.world.reserves)}:{})},season:{...c.season!,days:[...c.season!.days],firstAppearance:{...c.season!.firstAppearance},...(c.season!.emergency?{emergency:structuredClone(c.season!.emergency)}:{}),...(c.season!.options?{options:structuredClone(c.season!.options)}:{}),...(c.season!.protectedRoster?{protectedRoster:structuredClone(c.season!.protectedRoster)}:{})},phaseContext:structuredClone(c.phaseContext)};}
