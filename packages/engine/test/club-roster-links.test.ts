import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareSchoolCompetitionGame } from '../src/high-school-game.js';
import { kboClubGameContext } from '../src/kbo-club-progress.js';
import { createKboCompetitionGameWorld } from '../src/kbo-game-world.js';
import { createKboPostseason } from '../src/kbo-postseason.js';
import { applyKboClubCommand, kboClubScreen } from '../src/kbo-club-command.js';

test('S14 identities resolve to the same own-team player on the S16 read-only detail', () => {
  const game=applyKboClubCommand(null,{type:'CLUB_CREATE',payload:{seed:'roster-links',difficulty:'REALISTIC',clubId:'LG'}});
  const rows=kboClubScreen(game,'S14').lines;
  assert.equal(rows.length,50);
  assert.ok(rows.every(row=>!!row.playerKey),'every roster entry has a stable key, not a display-name lookup');
  assert.equal(new Set(rows.map(row=>row.playerKey)).size,rows.length);
  for (const row of rows) {
    const name=game.world.players[row.playerKey!]!.name;
    assert.ok(row.value.startsWith(name+' · '));
    assert.ok(kboClubScreen(game,'S16',{playerKey:row.playerKey!}).lines[0]!.value.startsWith(name+' · '));
  }
  const opponent=game.world.clubs.find(club=>club.id!=='LG')!.roster[0]!;
  assert.throws(()=>kboClubScreen(game,'S16',{playerKey:opponent}),/CLUB_PLAYER_NOT_FOUND/);
});

test('S14 exchange advertises only valid own-club pairs, rejects stale or reversed choices and locks in review', () => {
  const game = applyKboClubCommand(null, {type:'CLUB_CREATE',payload:{seed:'roster-swap',difficulty:'REALISTIC',clubId:'LG'}});
  const choices = kboClubScreen(game, 'S14').rosterExchange!;
  assert.equal(choices.locked, false);
  const [down, options] = Object.entries(choices.eligible)[0]!;
  const up = options[0]!;
  const swap = (out: string, into: string, revision: number) => ({type:'CLUB_FIRST_TEAM', payload:{demote:out,promote:into,gameRevision:revision}});
  const next = applyKboClubCommand(game, swap(down, up, choices.gameRevision));
  assert.deepEqual(kboClubScreen(next,'S14').lines.filter(row=>row.playerKey===down||row.playerKey===up).map(row=>[row.playerKey,row.label]), [[up,'1군'],[down,'2군']]);
  assert.throws(()=>applyKboClubCommand(next,swap(down,up,choices.gameRevision)),/CLUB_GAME_REVISION_CHANGED/);
  const other = game.world.clubs.find(club=>club.id!=='LG')!.roster[0]!;
  assert.throws(()=>applyKboClubCommand(game,swap(down,other,game.revision)),/INVALID_CLUB_FIRST_TEAM/);
  assert.throws(()=>applyKboClubCommand(game,swap(up,down,game.revision)),/INVALID_CLUB_FIRST_TEAM/);
  const review = {...game,phase:'SEASON_REVIEW' as const};
  assert.deepEqual(kboClubScreen(review,'S14').rosterExchange?.eligible,{});
  assert.equal(kboClubScreen(review,'S14').rosterExchange?.locked,true);
  assert.throws(()=>applyKboClubCommand(review,swap(down,up,game.revision)),/CLUB_FIRST_TEAM_LOCKED/);
  assert.equal(kboClubScreen(game,'S13').rosterExchange,undefined);
  const club = game.world.clubs.find(club=>club.id==='LG')!;
  const reserve = club.roster.filter(key=>!club.firstTeam.includes(key));
  const blocked = club.firstTeam.flatMap(key => reserve.filter(up => !choices.eligible[key]?.includes(up)).map(up => [key, up] as const));
  assert.ok(blocked.length>0,'not all pairs preserve the required positions');
  assert.throws(()=>applyKboClubCommand(game,swap(blocked[0]![0],blocked[0]![1],game.revision)),/INVALID_CLUB_FIRST_TEAM/);
  const scheduled = game.schedule.KBO[0]!;
  const job = prepareSchoolCompetitionGame(createKboCompetitionGameWorld(game.world,'KBO',''),game.records,scheduled,kboClubGameContext(game,'KBO'));
  const pendingGame = { leagueKey:'KBO' as const, job };
  const regular = { ...game, phase:'SEASON_PROGRESS' as const, progress:{nextWorldDay:scheduled.worldDay,pendingGame} };
  const postseason = createKboPostseason(game.world.seasonKey,game.world.clubs.slice(0,5).map(c=>c.id));
  const playoffs = { ...game, phase:'POSTSEASON_PROGRESS' as const, postseasonProgress:{nextWorldDay:scheduled.worldDay,postseason,pendingGame} };
  for (const underway of [regular,playoffs]) {
    assert.equal(kboClubScreen(underway,'S14').rosterExchange?.locked,true);
    assert.throws(()=>applyKboClubCommand(underway,swap(down,up,game.revision)),/CLUB_FIRST_TEAM_LOCKED/);
  }
});
