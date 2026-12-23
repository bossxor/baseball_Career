import {usMajorCallupAdditionalUsd} from './us-season.js';
import {assertUsMilitaryPlayable} from './us-military-plan.js';
import {canonicalJson} from './game.js';
import {roleScore} from '@playball/rules';
import type {UsCareer} from './us-career-entry.js';
import {assertUsCareerRevision,assertActiveUsRosterWorld} from './us-career-entry.js';
import type {UsLevel} from './us-world.js';
import {US_LEVEL_MEANS} from './us-world.js';
import type {UsProgress} from './us-season.js';
import {recordTotals} from './records.js';
import {recentBattingPerformance,recentPitchingPerformance} from './lineup.js';
import {emptyBatting,emptyPitching} from './stats.js';
import {createWorldEvent,eventDefinition,resolveEventChoice,completeEventDomain} from './events.js';
const LEVELS:readonly UsLevel[]=['ROOKIE','A','AA','AAA','MLB'];
export interface UsLevelReview {receiptKey:string;registrationKey:string;level:UsLevel;teamGames:number;day:number;score:number;sample:number;to:UsLevel|null;otherKey:string|null;outcome:'BELOW'|'INJURED'|'NO_SAMPLE'|'NO_SLOT'|'OFFERED';reason?:string}
export interface UsLevelMove {receiptKey:string;eventKey:string;reviewKey:string;from:UsLevel;to:UsLevel;otherKey:string;day:number}
export function usCompetitionScore(c:Pick<UsCareer,'world'|'records'>,key:string,level:UsLevel,t=recordTotals(c.records,{leagueKey:level,phase:'REGULAR',seasonKey:c.world.seasonKey})):number {const p=c.world.players[key]!,perf=p.kind==='HITTER'?recentBattingPerformance(t.batting[key]??emptyBatting()):recentPitchingPerformance(t.pitching[key]??emptyPitching());return .8*roleScore(p.kind,p.abilities,p.position)+.2*perf;}
/** One review per24 actual current-level team games, and at least seven dates after any previous review. */
export function reviewUsLevel(c:UsCareer,day:number,progress:UsProgress):UsCareer|null {
 const s=c.season!,lastMove=s.levelMoves?.at(-1),registrationKey=lastMove?.receiptKey??s.receiptKey,level=c.registration.level,player=c.world.players[c.protagonistKey]!,games=Object.values(c.records.games).filter(g=>g.scope.seasonKey===c.world.seasonKey&&g.scope.leagueKey===level&&g.scope.phase==='REGULAR'&&g.worldDay>(lastMove?.day??s.firstDay-1)&&g.worldDay<=day&&Object.hasOwn(g.teams,c.protagonistOrganizationId)),previous=(s.levelReviews??[]).filter(r=>r.registrationKey===registrationKey),count=games.length,old=previous.at(-1);if(count<24 || count%24 || old&&old.teamGames>=count || old&&day-old.day<7)return null;
 const next=structuredClone(c),totals=recordTotals({...c.records,games:Object.fromEntries(games.map(g=>[g.gameKey,g]))},{leagueKey:level,seasonKey:c.world.seasonKey,phase:'REGULAR'}),sample=player.kind==='HITTER'?(totals.batting[c.protagonistKey]?.PA??0):(totals.pitching[c.protagonistKey]?.outs??0),score=usCompetitionScore(c,c.protagonistKey,level),low=score<US_LEVEL_MEANS[level]-10,demote=low&&previous.at(-1)?.score!==undefined&&previous.at(-1)!.score<US_LEVEL_MEANS[level]-10,index=LEVELS.indexOf(level),to=demote?(index>0?LEVELS[index-1]!:null):index<4?LEVELS[index+1]!:null,review:UsLevelReview={receiptKey:JSON.stringify(['us-level-review',registrationKey,count]),registrationKey,level,teamGames:count,day,score,sample,to:null,otherKey:null,outcome:'BELOW'};
 if(Object.hasOwn(c.health.injuries,c.protagonistKey))review.outcome='INJURED';else if(!demote&&sample<(player.kind==='HITTER'?80:player.position==='SP'?60:30))review.outcome='NO_SAMPLE';else if(to&&(demote||score>=US_LEVEL_MEANS[level]+5)&&(to!=='MLB'||score>=75)){
 const org=next.world.organizations.find(o=>o.id===c.protagonistOrganizationId)!,protectedRoster=s.protectedRoster??Object.fromEntries(c.world.organizations.map(o=>[o.id,[...o.levels.MLB]])),options=s.options??{},emergency=new Set(Object.entries(s.emergency?.entries??{}).filter(([,e])=>e.releasedDay===null).map(([key])=>key)),candidates=org.levels[to].filter(k=>!emergency.has(k)&&c.world.players[k]!.kind===player.kind && c.world.players[k]!.position===player.position && !Object.hasOwn(c.health.injuries,k) && (to!=='MLB'||(options[k]?.used??0)<3)).sort((a,b)=>usCompetitionScore(c,a,to)-usCompetitionScore(c,b,to)||(a<b?-1:1)),other=candidates[0];let reason:string|undefined;
 if(!other)reason='NO_COMPATIBLE_SLOT';else if(to==='MLB'&&!protectedRoster[org.id]!.includes(c.protagonistKey)&&protectedRoster[org.id]!.length>=40)reason='PROTECTED_40_FULL';else if(demote&&level==='MLB'&&(options[c.protagonistKey]?.used??0)>=3&&options[c.protagonistKey]?.consent!=='STAY')reason=options[c.protagonistKey]?.consent==='FA'?'OPTION_FA_ELECTED':'MINOR_CONSENT_REQUIRED';else if(to==='MLB'&&c.contract.type==='US_MINOR'&&!s.majorActivation){const extra=usMajorCallupAdditionalUsd(c,day+1);if(c.inventory.clubs.find(o=>o.id===org.id)!.availableBudgetUsd<extra)reason='CONTRACT_BUDGET';}
 if(reason){review.outcome='NO_SLOT';review.reason=reason;}else{review.outcome='OFFERED';review.to=to;review.otherKey=other!;next.season!.protectedRoster=structuredClone(protectedRoster);}
 }
 next.season!.levelReviews=[...(s.levelReviews??[]),review];if(review.outcome!=='OFFERED')return next;
 const definitionId=demote?'E61':review.to==='MLB'?'E60':'E59',d=eventDefinition(definitionId),event=createWorldEvent({definitionId,worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,evidence:{version:1,type:d.evidenceDomain,fields:{playerSimulationKey:c.protagonistKey,promotionDecisionIdOrFirstAppearanceId:review.receiptKey}},resume:{worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,phase:'SEASON_PROGRESS',competitionKey:level,registrationKey:c.protagonistOrganizationId,sourceRevision:c.revision+1},sourceSequence:c.events.length+1,worldDay:day});next.events=[...c.events,event];next.phaseContext={phase:'EVENT_DECISION',eventKey:event.eventKey,resume:structuredClone(progress)};return next;
}
export function resolveUsLevelEvent(c:UsCareer,revision:number,input:{eventKey:string;eventVersion:number;command:string}):UsCareer {
 const out=resolveUsLevelEventResult(c,revision,input);if(out.navigation)throw new RangeError('US_RIGHTS_VIEW_ONLY');return out.career;
}
/** Navigation keeps E61 open; existing career-only callers retain their domain result. */
export function resolveUsLevelEventResult(c:UsCareer,revision:number,input:{eventKey:string;eventVersion:number;command:string}) {
 assertUsMilitaryPlayable(c);
 assertUsCareerRevision(c,revision);const phase=c.phaseContext,review=c.season?.levelReviews?.at(-1),event=c.events.find(e=>e.eventKey===input.eventKey);if(phase.phase!=='EVENT_DECISION'||phase.resume.phase!=='SEASON_PROGRESS'||phase.eventKey!==input.eventKey||!event||!review||review.outcome!=='OFFERED'||!review.to||!review.otherKey||!['E59','E60','E61'].includes(event.definitionId)||event.evidence.fields.promotionDecisionIdOrFirstAppearanceId!==review.receiptKey)throw new RangeError('INVALID_US_LEVEL_EVENT');const basis:UsCareer={...c,revision:event.resume.sourceRevision-1,events:c.events.filter(e=>e.eventKey!==event.eventKey),phaseContext:structuredClone(phase.resume),season:{...c.season!,levelReviews:c.season!.levelReviews!.slice(0,-1)}};const projected=reviewUsLevel(basis,review.day,phase.resume),expected=projected?.season?.levelReviews?.at(-1),expectedEvent=projected?.events.at(-1);if(event.resume.sourceRevision<1||event.resume.sourceRevision>c.revision+1||phase.resume.pendingGame||phase.resume.nextWorldDay!==review.day+1||!expected||canonicalJson(expected)!==canonicalJson(review)||canonicalJson(expectedEvent)!==canonicalJson(event))throw new RangeError('US_LEVEL_REVIEW_CHANGED');const context={worldKey:c.world.worldKey,seasonKey:c.world.seasonKey,worldDay:event.occurredWorldDay,eligibleCommands:event.definitionId==='E59'?['CONFIRM_PROMOTION','DEFER_PROMOTION']:event.definitionId==='E60'?['CONFIRM_CALLUP']:['CONFIRM_DEMOTION','OPEN_RIGHTS']},choice=resolveEventChoice(event,input.eventVersion,input.command,null,context);if(choice.navigation)return {career:c,navigation:choice.navigation};if(!choice.domain)throw new RangeError('US_RIGHTS_VIEW_ONLY');const next=structuredClone(c),s=next.season!,org=next.world.organizations.find(o=>o.id===c.protagonistOrganizationId)!;
 if(input.command!=='DEFER_PROMOTION'){if(!org.levels[c.registration.level].includes(c.protagonistKey)||!org.levels[review.to].includes(review.otherKey))throw new RangeError('US_LEVEL_SLOT_CHANGED');org.levels[c.registration.level]=org.levels[c.registration.level].map(k=>k===c.protagonistKey?review.otherKey!:k).sort();org.levels[review.to]=org.levels[review.to].map(k=>k===review.otherKey?c.protagonistKey:k).sort();s.levelMoves=[...(s.levelMoves??[]),{receiptKey:JSON.stringify(['us-level-move',review.receiptKey]),eventKey:event.eventKey,reviewKey:review.receiptKey,from:c.registration.level,to:review.to,otherKey:review.otherKey,day:review.day}];next.registration={...next.registration,level:review.to};
 if(review.to==='MLB'){const roster=s.protectedRoster![org.id]!;if(!roster.includes(c.protagonistKey)){if(roster.length>=40)throw new RangeError('US_PROTECTED_40_FULL');roster.push(c.protagonistKey);}if(next.contract.type==='US_MINOR'&&!s.majorActivation){const contractKey=JSON.stringify(['us-major-entry',c.contract.contractKey,c.world.seasonKey]),effectiveDay=review.day+1,extra=usMajorCallupAdditionalUsd(c,effectiveDay),club=next.inventory.clubs.find(o=>o.id===org.id)!;if(extra>club.availableBudgetUsd)throw new RangeError('US_MAJOR_CONTRACT_BUDGET');next.inventory=structuredClone(next.inventory);next.inventory.clubs.find(o=>o.id===org.id)!.availableBudgetUsd-=extra;s.majorActivation={contractKey,fromContractKey:c.contract.contractKey,effectiveDay,annualSalaryUsd:800000,reservedAdditionalUsd:extra};next.contract={...next.contract,type:'US_MAJOR',contractKey,annualSalaryUsd:800000,...(c.kboTransfer?.origin?{years:1}:{})};}}
 assertActiveUsRosterWorld(next.world);}
 const resolved=completeEventDomain(event,choice.domain,JSON.stringify(['us-level-choice',review.receiptKey,input.command]),context);next.events=next.events.map(e=>e.eventKey===event.eventKey?resolved:e);next.phaseContext=structuredClone(phase.resume);next.revision++;return {career:next,navigation:null};
}
/** Three spent option seasons require an explicit stay-or-FA choice before a demotion can be offered. */
export function recordUsMinorOptionChoice(c:UsCareer,revision:number,choice:'STAY'|'FA'):UsCareer {
 assertUsMilitaryPlayable(c);
 assertUsCareerRevision(c,revision);const current=c.season?.options?.[c.protagonistKey];if(c.registration.level!=='MLB'||!current||current.used<3)throw new RangeError('US_OPTION_CHOICE_NOT_REQUIRED');if(current.consent===choice)return c;if(current.consent)throw new RangeError('US_OPTION_CHOICE_CONFLICT');
 const next=structuredClone(c);next.season!.options![c.protagonistKey]!.consent=choice;next.revision++;return next;
}
/** Only the just-closed review can interrupt play. Old save receipts do not rewind the league clock. */
export function pendingUsMinorOptionReview(c:UsCareer):UsLevelReview|null {
 const phase=c.phaseContext,season=c.season,review=season?.levelReviews?.at(-1),rights=season?.options?.[c.protagonistKey];
 if(phase.phase!=='SEASON_PROGRESS'||phase.pendingGame||c.registration.level!=='MLB'||!rights||rights.used<3||rights.consent||review?.level!=='MLB'||review.outcome!=='NO_SLOT'||review.reason!=='MINOR_CONSENT_REQUIRED'||review.day+1!==phase.nextWorldDay)return null;
 return review;
}
/** Reopen the same 24-game review after consent, not another 24 games later. Choosing FA rejects this assignment;
 * it neither signs a new contract nor forfeits existing guaranteed money (M2-DO). */
export function decideUsMinorOptionReview(c:UsCareer,revision:number,reviewKey:string,choice:'STAY'|'FA'):UsCareer {
 assertUsMilitaryPlayable(c);assertUsCareerRevision(c,revision);
 const review=pendingUsMinorOptionReview(c),phase=c.phaseContext;
 if(!review||review.receiptKey!==reviewKey||phase.phase!=='SEASON_PROGRESS')throw new RangeError('US_OPTION_REVIEW_CHANGED');
 if(choice!=='STAY'&&choice!=='FA')throw new RangeError('INVALID_US_OPTION_CHOICE');
 const before={...c,season:{...c.season!,levelReviews:c.season!.levelReviews!.slice(0,-1)}};
 const original=reviewUsLevel(before,review.day,phase)?.season?.levelReviews?.at(-1);
 if(!original||canonicalJson(original)!==canonicalJson(review))throw new RangeError('US_OPTION_REVIEW_CHANGED');
 const chosen=recordUsMinorOptionChoice(before,revision,choice);
 const updated=reviewUsLevel(chosen,review.day,phase),result=updated?.season?.levelReviews?.at(-1);
 if(!updated||result?.receiptKey!==reviewKey||(choice==='STAY'?updated.events.at(-1)?.definitionId!=='E61'||result.outcome!=='OFFERED':result.reason!=='OPTION_FA_ELECTED'))throw new RangeError('US_OPTION_REVIEW_CHANGED');
 return updated;
}
export function settleUsMinorOptions(c:UsCareer,day:number):void {const s=c.season!;if(!s.protectedRoster)return;s.options??={};for(const org of c.world.organizations)for(const key of s.protectedRoster[org.id]??[]){const level=LEVELS.slice(0,4).find(l=>org.levels[l]!.includes(key));if(!level||!c.seasonSchedule!.leagues[level].some(g=>g.worldDay===day&&(g.homeTeamKey===org.id||g.awayTeamKey===org.id)))continue;const o=s.options[key]??{used:0,seasons:[],minorGames:0};if(o.lastCountedDay===day)continue;if(o.lastCountedDay!==undefined&&o.lastCountedDay>day)throw new RangeError('US_OPTION_DATE_REVERSED');o.lastCountedDay=day;o.minorGames++;if(o.minorGames>=20&&o.used<3&&!o.seasons.includes(c.world.seasonKey)){o.used++;o.seasons=[...o.seasons,c.world.seasonKey];}s.options[key]=o;}}
