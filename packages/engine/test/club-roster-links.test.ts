import assert from 'node:assert/strict';
import test from 'node:test';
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
