import type {KboClubGame} from './kbo-club-game.js';
import type {NationalEvent} from './kbo-club-national.js';
import {collegeLeagueCandidates,npcHostPostseasonEndDay} from './college-national-host.js';
import {virtualMlbPostseasonEndDay} from './kbo-p12-window.js';
import {createNationalSelection,nationalLineupBatting} from './national-selection.js';
import type {NationalSelectionSnapshot} from './national-selection.js';
import {createNationalBracket,advanceNationalMatch,prepareNationalMatch,nextNationalMatch,nationalNationPreset,p12ActualWindow,nationalCalendarWindow} from './national-bracket.js';
import type {NationalBracket} from './national-bracket.js';
import {koreaNationalTeam,nationalControlTeam} from './national-tournament.js';
import {koreaGameProgress,commitNationalPitchXp,nationalPitchDevelopment,settleNationalRosterDay} from './national-progress.js';
import {replaceNationalInjuryWithEmergency} from './national-injury-replacement.js';
import {nationalDayEvidence} from './national-day-audit.js';
import {putGameContribution} from './records.js';

export interface ClubTournament {selection:NationalSelectionSnapshot;bracket:NationalBracket;nextDay:number}
export function currentClubTournament(game:KboClubGame){
 return game.clubTournaments?.find(t=>t.bracket.seasonKey===game.world.seasonKey&&t.nextDay<t.bracket.window.endDay);
}
function alreadyPlayed(game:KboClubGame,type:NationalEvent){
 return game.clubTournaments?.some(t=>t.bracket.seasonKey===game.world.seasonKey&&t.bracket.tournament===type);
}
/** Old roster-only saves never acquire retrospective fixtures. Actual starts require a free, aligned calendar window. */
export function dueClubTournament(game:KboClubGame):NationalEvent|undefined{
 if(currentClubTournament(game)||game.seasonClose)return undefined;
 return game.world.calendar.international.find(w=>{
  if(alreadyPlayed(game,w.type))return false;
  if(w.type==='P12')return game.phase==='SEASON_REVIEW'&&!!game.postseason?.championKey;
  if(w.type==='WBC'&&game.phase==='PRESEASON_SETUP')return !Object.values(game.schedule).flat().some(g=>g.worldDay<w.endDay);
  return game.phase==='SEASON_PROGRESS'&&game.progress?.nextWorldDay===w.startDay&&!game.progress.pendingGame;
 })?.type;
}
export function limitClubDays(game:KboClubGame,maxDays:number){
 if(!Number.isSafeInteger(maxDays)||maxDays<1||maxDays>7)throw new RangeError('INVALID_ADVANCE_DAYS');
 const day=game.progress?.nextWorldDay;if(day===undefined)return maxDays;
 return Math.min(maxDays,...game.world.calendar.international.filter(w=>w.type!=='P12'&&w.startDay>day&&!alreadyPlayed(game,w.type)).map(w=>w.startDay-day));
}
export function startClubTournament(game:KboClubGame,type:NationalEvent):KboClubGame{
 if(dueClubTournament(game)!==type)throw new RangeError('CLUB_NATIONAL_NOT_DUE');
 const {worldKey,seasonKey,seed}=game.world;
 const window=type==='P12'?p12ActualWindow(Number(seasonKey),{kboPostseasonEndDay:npcHostPostseasonEndDay({game}),usPostseasonEndDay:virtualMlbPostseasonEndDay(game)}):nationalCalendarWindow(Number(seasonKey),type);
 if(game.phase==='SEASON_PROGRESS'&&game.days?.days.at(-1)?.day!==window.startDay-1)throw new RangeError('NON_CHRONOLOGICAL_PRO_DAY');
 if(Object.values(game.schedule).flat().some(g=>g.worldDay>=window.startDay&&g.worldDay<window.endDay))throw new RangeError('NATIONAL_DOMESTIC_COLLISION');
 const selection=createNationalSelection({worldKey,seasonKey,seed,tournament:type,records:game.records,candidates:collegeLeagueCandidates({game})});
 const bracket:NationalBracket={...createNationalBracket({worldKey,seasonKey,seed:seed+':national:'+type+':'+seasonKey,tournament:type,window}),dayCloseVersion:1,dayReceipts:[],fatigueSettledDays:[]};
 return {...game,revision:game.revision+1,clubTournaments:[...(game.clubTournaments??[]),{selection,bracket,nextDay:window.startDay}]};
}
function store(game:KboClubGame,t:ClubTournament):KboClubGame{
 return {...game,revision:game.revision+1,clubTournaments:game.clubTournaments!.map(x=>x.bracket.competitionId===t.bracket.competitionId?t:x)};
}
/** One save-sized native game or one day close. Pending extra innings are never rerolled on resume. */
export function advanceClubTournament(game:KboClubGame,revision:unknown):KboClubGame{
 if(revision!==game.revision)throw new RangeError('CLUB_GAME_REVISION_CHANGED');
 const active=currentClubTournament(game);if(!active)throw new RangeError('CLUB_NATIONAL_NOT_OPEN');
 let {bracket,selection}=active;const day=active.nextDay,match=nextNationalMatch(bracket);
 if(match&&match.day<day)throw new RangeError('NATIONAL_DAY_OUT_OF_ORDER');
 if(match?.day===day){
  if(!bracket.pendingGame){
   const hasKorea=match.home==='KOR'||match.away==='KOR',progress=hasKorea?koreaGameProgress(bracket):null;
   if(progress&&(progress.count===0||progress.lastStage!==match.stage)){
    const unavailable=new Set(Object.keys(game.health.injuries));
    for(const slot of selection.roster.slots)if(unavailable.has(slot.playerKey))selection=replaceNationalInjuryWithEmergency({selection,worldKey:game.world.worldKey,seasonKey:game.world.seasonKey,seed:game.world.seed,records:game.records,candidates:collegeLeagueCandidates({game})},slot.playerKey,unavailable);
   }
   const team=(id:string)=>id==='KOR'?koreaNationalTeam(game,selection,progress!.count,nationalLineupBatting(game.records,selection),day):nationalControlTeam(id,nationalNationPreset(bracket.tournament).find(n=>n.id===id)!.strength);
   const teams=[team(match.away),team(match.home)] as const;
   bracket=prepareNationalMatch(bracket,teams,nationalPitchDevelopment(game,teams));
  }
  const out=advanceNationalMatch(bracket),next={...game};
  if(out.contribution&&out.finalGame){
   if(Object.hasOwn(next.records.games,out.contribution.gameKey))throw new RangeError('NATIONAL_GAME_ALREADY_RECORDED');
   next.records=putGameContribution(next.records,out.contribution).ledger;commitNationalPitchXp(next,out.finalGame);
  }
  return store(next,{bracket:out.bracket,selection,nextDay:day});
 }
 const {next,receipt}=settleNationalRosterDay(game,bracket,day,selection);
 bracket={...bracket,dayReceipts:[...bracket.dayReceipts!,receipt],fatigueSettledDays:[...bracket.fatigueSettledDays!,day]};
 if(game.phase==='SEASON_PROGRESS'){
  if(!game.days||game.days.days.at(-1)?.day!==day-1||game.progress?.nextWorldDay!==day)throw new RangeError('NON_CHRONOLOGICAL_PRO_DAY');
  next.days={...game.days,days:[...game.days.days,{day,evidence:nationalDayEvidence(bracket,day,receipt.gameKeys,receipt.rosterKeys),result:receipt.result}]};
  next.progress={...game.progress,nextWorldDay:day+1};
 }
 if(day+1===bracket.window.endDay){
  if(match||bracket.pendingGame)throw new RangeError('NATIONAL_DAY_GAMES_PENDING');
  // A legacy selection remains in old saves; the actual squad is authoritative in this competition's snapshot.
  if(!next.national?.some(r=>r.seasonKey===bracket.seasonKey&&r.type===bracket.tournament))next.national=[...(next.national??[]),{seasonKey:bracket.seasonKey,type:bracket.tournament,playerKeys:selection.roster.slots.map(s=>s.playerKey)}];
 }
 return store(next,{bracket,selection,nextDay:day+1});
}
