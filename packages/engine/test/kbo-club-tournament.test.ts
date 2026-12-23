import test from 'node:test';
import assert from 'node:assert/strict';
import {createKboClubGame} from '../src/kbo-club-game.js';
import {applyKboClubCommand,kboClubScreen} from '../src/kbo-club-command.js';
import {auditCareerNationalDays} from '../src/national-day-audit.js';
import {canonicalJson} from '../src/game.js';

test('WBC club save plays every official game, resumes the same checkpoint and releases domestic play only after final day',()=>{
 let game=createKboClubGame({worldKey:'club-wbc',seed:'midnight',difficulty:'REALISTIC',clubId:'LG',startYear:2030,calendarVersion:'calendar-2'});
 const before=game, action=(type:string)=>{const cmd=kboClubScreen(game,'S13').commands.find(c=>c.type===type);assert.ok(cmd,type);game=applyKboClubCommand(game,cmd);return cmd;};
 assert.ok(!kboClubScreen(game,'S13').commands.some(c=>c.type==='CLUB_START'));
 assert.throws(()=>applyKboClubCommand(game,{type:'CLUB_START',payload:{}}),/CLUB_NATIONAL_PENDING/);
 action('CLUB_NATIONAL'); const first=game;const step=action('CLUB_NATIONAL_ADVANCE');
 assert.equal(canonicalJson(applyKboClubCommand(JSON.parse(JSON.stringify(first)),step)),canonicalJson(game));
 assert.throws(()=>applyKboClubCommand(game,step),/CLUB_GAME_REVISION_CHANGED/);
 let count=0;while(kboClubScreen(game,'S13').commands.some(c=>c.type==='CLUB_NATIONAL_ADVANCE')){action('CLUB_NATIONAL_ADVANCE');assert.ok(++count<250);}
 const t=game.clubTournaments!.at(-1)!;
 assert.equal(t.bracket.results.length,47);
 const rows=Object.values(game.records.games);assert.equal(rows.length,47);
 assert.ok(rows.every(g=>g.scope.leagueKey==='WBC'&&g.scope.phase==='INTERNATIONAL'));
 assert.equal(t.selection.roster.slots.length,28);assert.equal(t.bracket.dayReceipts?.length,21);
 assert.ok(game.health.games.length>=4);assert.ok(game.national?.some(r=>r.playerKeys.length===28));
 auditCareerNationalDays({...game,national:{invitations:[],competitions:[],benefits:[],brackets:[t.bracket]}},true);
 assert.equal(before.revision,0); assert.equal(Object.keys(before.records.games).length,0);
 action('CLUB_START');assert.equal(game.phase,'SEASON_PROGRESS');assert.ok(game.progress!.nextWorldDay>=t.bracket.window.endDay);
});

for(const [event,startYear,expectedGames] of [['AG',2030,16],['OLY',2028,10]] as const){
 test(event+' midseason freeze: all matches and days are settled, domestic resume does not double count',()=>{
  const created=createKboClubGame({worldKey:'club-'+event,seed:'midnight',difficulty:'REALISTIC',clubId:'LG',startYear});
  const game0=applyKboClubCommand(created,{type:'CLUB_START',payload:{}}),window=created.world.calendar.international.find(w=>w.type===event)!;
  // Controlled entry at the end of the preceding domestic day; competition games and every subsequent day are native.
  let game={...game0,progress:{nextWorldDay:window.startDay,pendingGame:null},days:{...game0.days!,days:[{day:window.startDay-1,evidence:'fixture:previous-regular-day',result:{injured:[],recovered:[]}}]}} as typeof game0;
  const command=(type:string)=>{const cmd=kboClubScreen(game,'S13').commands.find(c=>c.type===type);assert.ok(cmd,type);game=applyKboClubCommand(game,cmd);};
  command('CLUB_NATIONAL');for(let n=0;game.clubTournaments![0]!.nextDay<window.endDay;n++){assert.ok(n<120);command('CLUB_NATIONAL_ADVANCE');}
  const bracket=game.clubTournaments![0]!.bracket;
  assert.equal(bracket.results.length,expectedGames);assert.equal(bracket.dayReceipts!.length,window.endDay-window.startDay);assert.equal(game.progress!.nextWorldDay,window.endDay);
  assert.equal(new Set(game.days!.days.map(d=>d.day)).size,game.days!.days.length);
  assert.ok(kboClubScreen(game,'S13').commands.some(c=>c.type==='CLUB_ADVANCE'));
  auditCareerNationalDays({...game,national:{invitations:[],competitions:[],benefits:[],brackets:[bracket]}},true);
 });
}

test('a locked national tournament cannot be altered by domestic lineup controls on another screen',()=>{
 const start=createKboClubGame({worldKey:'club-lock',seed:'midnight',difficulty:'REALISTIC',clubId:'LG',startYear:2030,calendarVersion:'calendar-2'});
 const opening=kboClubScreen(start,'S13').commands.find(c=>c.type==='CLUB_NATIONAL')!;
 const active=applyKboClubCommand(start,opening);
 assert.ok(kboClubScreen(active,'S15').commands.length===0);
 assert.throws(()=>applyKboClubCommand(active,{type:'CLUB_LINEUP',payload:{auto:true}}),/CLUB_NATIONAL_PENDING/);
 assert.equal(kboClubScreen(active,'S14').lines.length,50);
});
