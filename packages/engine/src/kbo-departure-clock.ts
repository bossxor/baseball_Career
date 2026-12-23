import type {KboCareer} from './kbo-career-entry.js';
import {assertKboCareerRevision} from './kbo-career-version.js';
import {expireOrRejectKboPosting,KBO_POSTING_WINDOW_DAYS} from './kbo-posting.js';
import {expireOrRejectKboOverseasFa,KBO_OVERSEAS_FA_WINDOW_DAYS} from './kbo-overseas-fa.js';

/** A closed market still sets the earliest possible start day for the next market this season. */
export function kboDepartureWorldDay(c:KboCareer):number{
 const season=c.world.seasonKey;
 const windows=[...(c.posting?.windows??[]),...(c.overseasFa?.windows??[])].filter(w=>w.seasonKey===season);
 return Math.max(0,c.days?.seasonKey===season?(c.days.days.at(-1)?.day??0):0,
  ...(c.national?.brackets??[]).filter(b=>b.seasonKey===season).map(b=>b.dayReceipts?.at(-1)?.day??0),
  ...windows.map(w=>w.negotiationDay??w.issuedWorldDay??0));
}

/** Passing offseason time never simulates a game or advances service/registration. */
export function advanceKboDepartureClock(c:KboCareer,rev:number,kind:'POSTING'|'OVERSEAS',span:'DAY'|'DEADLINE'):KboCareer{
 assertKboCareerRevision(c,rev);
 if(c.phaseContext.phase!=='SEASON_REVIEW'||c.seasonClose?.seasonKey!==c.world.seasonKey)throw new RangeError('KBO_DEPARTURE_NOT_AVAILABLE');
 if((span!=='DAY'&&span!=='DEADLINE')||(kind!=='POSTING'&&kind!=='OVERSEAS'))throw new RangeError('INVALID_KBO_DEPARTURE_CLOCK');
 const market=kind==='POSTING'?c.posting?.windows.find(w=>w.seasonKey===c.world.seasonKey&&w.status==='APPROVED')
  :c.overseasFa?.windows.find(w=>w.seasonKey===c.world.seasonKey&&w.status==='OPEN');
 if(!market||!market.offers||market.issuedWorldDay===undefined||market.expiresWorldDay===undefined)throw new RangeError('KBO_DEPARTURE_NOT_AVAILABLE');
 const issued=market.issuedWorldDay,deadline=market.expiresWorldDay,now=kboDepartureWorldDay(c);
 if(![issued,deadline,now].every(Number.isSafeInteger)||issued<0||deadline-issued!==(kind==='POSTING'?KBO_POSTING_WINDOW_DAYS:KBO_OVERSEAS_FA_WINDOW_DAYS)
  ||now<issued||now>=deadline)throw new RangeError('INVALID_KBO_DEPARTURE_CLOCK');
 const day=span==='DAY'?now+1:deadline;
 const next=day<deadline?{...c,revision:c.revision+1}:kind==='POSTING'?expireOrRejectKboPosting(c,rev,'EXPIRED'):expireOrRejectKboOverseasFa(c,rev,'EXPIRED');
 if(kind==='POSTING'){
  const ledger=next.posting!;
  return {...next,posting:{...ledger,windows:ledger.windows.map(w=>w.seasonKey===market.seasonKey?{...w,negotiationDay:day}:w)}};
 }
 const ledger=next.overseasFa!;
 return {...next,overseasFa:{...ledger,windows:ledger.windows.map(w=>w.seasonKey===market.seasonKey?{...w,negotiationDay:day}:w)}};
}
