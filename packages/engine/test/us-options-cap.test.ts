import test from 'node:test';
import assert from 'node:assert/strict';
import {usLevelFixture} from './us-level-fixture.js';
import {settleUsMinorOptions} from '../src/us-levels.js';

test('a consented assignment after three spent option years never consumes a fourth option season',()=>{
 const c=usLevelFixture('AAA',0),key=c.protagonistKey,org=c.protagonistOrganizationId,s=c.season!;
 s.protectedRoster={[org]:[key]};
 const year=Number(c.world.seasonKey),seasons=[year-3,year-2,year-1].map(String);
 s.options={[key]:{used:3,seasons:[...seasons],minorGames:0,consent:'STAY'}};
 const days=c.seasonSchedule!.leagues.AAA.filter(g=>g.homeTeamKey===org||g.awayTeamKey===org).slice(0,24).map(g=>g.worldDay);
 for(const d of days)settleUsMinorOptions(c,d);
 settleUsMinorOptions(c,days.at(-1)!);
 assert.equal(s.options[key]!.minorGames,24);
 assert.equal(s.options[key]!.used,3);
 assert.deepEqual(s.options[key]!.seasons,seasons);
});
