import {abilityKeys} from '@playball/rules';
import {confirmKboPreseasonPlan} from '../src/kbo-preseason.js';
import {confirmKboOpeningRoster} from '../src/kbo-opening-roster.js';
import {confirmKboSeasonSchedule} from '../src/kbo-schedule.js';
import {startKboRegularSeason} from '../src/kbo-progress.js';
import type {KboCareer} from '../src/kbo-career-entry.js';
import type {GameContribution} from '../src/records.js';
import {enteredKboCareer} from './fixtures.js';

export const started=()=>{const e=enteredKboCareer('HITTER'),p=confirmKboPreseasonPlan(e,e.revision),o=confirmKboOpeningRoster(p,p.revision),s=confirmKboSeasonSchedule(o,o.revision);return startKboRegularSeason(s,s.revision);};
/** Controlled FUTURES games of my club (not a full simulation); `units` sets every ability of my player. */
export function futures(n:number,units?:number):KboCareer {
 const c=structuredClone(started()),club=c.world.clubs.find(x=>x.id===c.protagonistClubId)!;
 // The fixture rookie opens on the first team; move me to futures by swapping with a futures player of my kind.
 if(club.firstTeam.includes(c.protagonistKey)){const me=c.world.players[c.protagonistKey]!,sub=club.roster.find(k=>!club.firstTeam.includes(k) && c.world.players[k]!.kind===me.kind && c.world.players[k]!.position===me.position)!;club.firstTeam=club.firstTeam.map(k=>k===c.protagonistKey?sub:k);c.registration={...c.registration,firstTeam:false,competitionKey:'FUTURES'};}
 if(units!==undefined){const p=c.world.players[c.protagonistKey]!;const v=Object.fromEntries(abilityKeys(p.kind).map(k=>[k,units]));c.world.players[c.protagonistKey]={...p,abilities:v,potential:{...v},careerPeaks:{...v}};}
 for(let i=0;i<n;i++){const gameKey=`fut-${i}`;c.records.games[gameKey]={gameKey,worldDay:i+1,scope:{seasonKey:c.world.seasonKey,leagueKey:'FUTURES',phase:'REGULAR'},teams:{[c.protagonistClubId]:{games:1,W:1,L:0,T:0,R:0,RA:0},opp:{games:1,W:0,L:1,T:0,R:0,RA:0}},batting:{},pitching:{},batterSplits:{},pitcherSplits:{},matchups:{}} as GameContribution;}
 return c;
}
