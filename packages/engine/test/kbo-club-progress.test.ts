import test from 'node:test';
import assert from 'node:assert/strict';
import { createKboClubGame, kboClubHome } from '../src/kbo-club-game.js';
import type { KboClubGame } from '../src/kbo-club-game.js';
import { startKboClubSeason, advanceKboClubGame, kboClubGameContext } from '../src/kbo-club-progress.js';
import { canonicalJson, createGame, runGameChunk } from '../src/game.js';
import { buildGameContribution } from '../src/records.js';
import type { GameContribution } from '../src/records.js';
import { game as fixtureGame } from './fixtures.js';

const fresh = () => createKboClubGame({ worldKey: 'club-p1', seed: 'club-progress-seed', difficulty: 'REALISTIC', clubId: 'LG' });
const roundTrip = (g: KboClubGame) => JSON.parse(JSON.stringify(g)) as KboClubGame;

function history(source: KboClubGame): GameContribution {
  return buildGameContribution(runGameChunk(createGame(fixtureGame('club-context-history'))).state,
    { seasonKey: source.world.seasonKey, leagueKey: 'FUTURES', phase: 'REGULAR' }, source.progress!.nextWorldDay - 1);
}

/** Runs `days` closed days, resuming from JSON after every call (chunks, pending games and all). */
function run(source: KboClubGame, days: number): KboClubGame {
  let g = source, closed = 0;
  for (let i = 0; i < 400 && closed < days; i++) {
    const out = advanceKboClubGame(roundTrip(g), g.revision, 1);
    g = out.game; closed += out.daysClosed;
    assert.notEqual(out.stopReason, 'ENGINE_LIMIT');
    if (out.stopReason === 'SEASON_REVIEW') break;
  }
  return g;
}

test('start needs a valid roster, happens once, and opens the first game day', () => {
  const g = fresh();
  assert.throws(() => advanceKboClubGame(g, g.revision), /INVALID_CLUB_PHASE/);
  const bad = structuredClone(g), club = bad.world.clubs.find(c => c.id === 'LG')!;
  club.firstTeam = club.firstTeam.slice(1);
  assert.throws(() => startKboClubSeason(bad, bad.revision), /CLUB_ROSTER_INVALID/);
  assert.throws(() => startKboClubSeason(g, g.revision + 1), /CLUB_GAME_REVISION_CHANGED/);
  const s = startKboClubSeason(g, g.revision);
  assert.equal(s.phase, 'SEASON_PROGRESS');
  assert.equal(s.progress!.nextWorldDay, Math.min(...[...g.schedule.KBO, ...g.schedule.FUTURES].map(x => x.worldDay)));
  assert.throws(() => startKboClubSeason(s, s.revision), /CLUB_SEASON_NOT_READY/);
  assert.equal(g.phase, 'PRESEASON_SETUP');
});

test('days play both leagues for the whole league, resume from JSON deterministically, and keep standings and fatigue consistent', () => {
  const s = startKboClubSeason(fresh(), 0), a = run(s, 3), b = run(s, 3);
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.equal(a.days!.days.length, 3);
  const games = Object.values(a.records.games);
  const day1 = s.progress!.nextWorldDay, scheduledFirst = [...s.schedule.KBO, ...s.schedule.FUTURES].filter(x => x.worldDay === day1);
  assert.ok(games.length >= scheduledFirst.length);
  assert.ok(scheduledFirst.every(x => Object.hasOwn(a.records.games, x.simulationKey)), 'every game of the first day is final');
  assert.ok(games.every(x => x.scope.phase === 'REGULAR' && ['KBO', 'FUTURES'].includes(x.scope.leagueKey)));
  const home = kboClubHome(a);
  assert.ok(home.standings.some(r => r.games > 0));
  assert.equal(home.standings.reduce((n, r) => n + r.W, 0), home.standings.reduce((n, r) => n + r.L + r.T, 0), 'every win has a loss');
  assert.ok(Object.values(a.world.players).some(p => p.fatigue > 0));
  assert.equal(a.progress!.nextWorldDay, s.progress!.nextWorldDay + 3, 'three consecutive days closed');
  assert.ok(a.progress!.pendingGame === null);
  // Input state is never mutated by a call.
  const before = canonicalJson(s); advanceKboClubGame(s, s.revision, 1); assert.equal(canonicalJson(s), before);
  assert.throws(() => advanceKboClubGame(s, s.revision, 8), /INVALID_ADVANCE_DAYS/);
});

test('a hurt or recovered player of my club stops the advance so the manager can react', () => {
  let g = startKboClubSeason(fresh(), 0), stop = '';
  for (let i = 0; i < 400 && stop !== 'HEALTH_CHANGE' && g.phase === 'SEASON_PROGRESS'; i++) {
    const out = advanceKboClubGame(roundTrip(g), g.revision, 1); g = out.game; stop = out.stopReason;
    if (g.days!.days.length >= 10) break;
  }
  const mine = new Set(g.world.clubs.find(c => c.id === 'LG')!.roster), hit = (d: { result: { injured: string[]; recovered: string[] } }) => [...d.result.injured, ...d.result.recovered].some(k => mine.has(k));
  const list = g.days!.days;
  // Every closed day before the last had no change of my club's health (otherwise the run would have stopped there).
  assert.ok(list.slice(0, -1).every(d => !hit(d)));
  assert.equal(stop === 'HEALTH_CHANGE', hit(list.at(-1)!));
});

test('committing another game keeps earlier records detached from the source', () => {
  const source = run(startKboClubSeason(fresh(), 0), 1);
  const firstGame = Object.keys(source.records.games)[0]!;
  const originalRecords = structuredClone(source.records);
  let next = source;
  for (let i = 0; i < 10 && next.records.revision === source.records.revision; i++) {
    next = advanceKboClubGame(next, next.revision).game;
  }
  assert.ok(next.records.revision > source.records.revision);
  assert.deepEqual(source.records, originalRecords);
  assert.deepEqual(next.records.games[firstGame], originalRecords.games[firstGame]);
  assert.notEqual(next.records.games[firstGame], source.records.games[firstGame]);
});

test('regular worker keeps projected players and books detached and checks the pending world basis', () => {
  const source = startKboClubSeason(fresh(), 0), before = canonicalJson(source);
  const next = advanceKboClubGame(source, source.revision).game;
  assert.equal(canonicalJson(source), before);
  assert.ok(next.progress!.pendingGame);
  const playerKey = Object.keys(next.world.players)[0]!, pitcherKey = Object.keys(next.world.repertoires)[0]!;
  assert.notEqual(next.world.players[playerKey], source.world.players[playerKey]);
  assert.notEqual(next.world.repertoires[pitcherKey], source.world.repertoires[pitcherKey]);
  next.world.players[playerKey]!.fatigue++;
  next.world.repertoires[pitcherKey]!.book.P01!++;
  assert.equal(canonicalJson(source), before);
  const changed = canonicalJson(next);
  assert.throws(() => advanceKboClubGame(roundTrip(next), next.revision), /STALE_SCHOOL_GAME/);
  assert.equal(canonicalJson(next), changed);
});

test('regular date queues preserve league and logical-key order for unsorted schedules through JSON resumes', () => {
  const source = startKboClubSeason(fresh(), 0), shuffled = roundTrip(source), first = source.progress!.nextWorldDay;
  shuffled.schedule.KBO = [...shuffled.schedule.KBO].reverse();
  shuffled.schedule.FUTURES = [...shuffled.schedule.FUTURES].reverse();
  const expected = run(source, 1), actual = run(shuffled, 1);
  assert.equal(canonicalJson({ ...actual, schedule: expected.schedule }), canonicalJson(expected));
  const order = (['KBO', 'FUTURES'] as const).flatMap(leagueKey => source.schedule[leagueKey]
    .filter(game => game.worldDay === first).map(game => ({ leagueKey, key: game.simulationKey })))
    .sort((a, b) => a.leagueKey === b.leagueKey ? (a.key < b.key ? -1 : 1) : (a.leagueKey < b.leagueKey ? -1 : 1));
  assert.deepEqual(Object.keys(actual.records.games), order.map(row => row.key));
});

test('a JSON-resumed pending game still rejects its changed schedule without mutating the source', () => {
  const started = startKboClubSeason(fresh(), 0), source = roundTrip(advanceKboClubGame(started, started.revision).game);
  const pending = source.progress!.pendingGame!;
  assert.ok(pending);
  const scheduled = source.schedule[pending.leagueKey].find(game => game.simulationKey === pending.job.game.input.simulationKey)!;
  scheduled.worldDay++;
  const before = canonicalJson(source);
  assert.throws(() => advanceKboClubGame(source, source.revision), /SCHOOL_SCHEDULE_MISMATCH/);
  assert.equal(canonicalJson(source), before);
});

test('regular contexts still reject corrupt batting, splits and matchups before simulation', () => {
  const source = startKboClubSeason(fresh(), 0), row = history(source);
  const batter = Object.keys(row.batting)[0]!, pitcher = Object.keys(row.pitching)[0]!, pair = Object.keys(row.matchups)[0]!;
  for (const damage of [
    (r: GameContribution) => { r.batting[batter]!.BB = NaN; },
    (r: GameContribution) => { r.batterSplits[batter]!.L.BB = Number.MAX_SAFE_INTEGER + 1; },
    (r: GameContribution) => { r.pitcherSplits[pitcher]!.L.outs = -1; },
    (r: GameContribution) => { r.matchups[pair]!.stats.RBI = Infinity; },
    (r: GameContribution) => { delete r.batterSplits[batter]; },
  ]) {
    const bad = structuredClone(source), changed = structuredClone(row);damage(changed);
    bad.records = { revision: 1, games: { [changed.gameKey]: changed } };
    const before = structuredClone(bad);
    let expected: Error | undefined;
    try { kboClubGameContext(bad, 'FUTURES'); } catch (error) { expected = error as Error; }
    assert.ok(expected);
    assert.throws(() => advanceKboClubGame(bad, bad.revision), { name: expected.name, message: expected.message });
    assert.deepEqual(bad, before);
  }
});

test('new totals overflow waits for the next preparation and postseason history stays excluded', () => {
  const source = startKboClubSeason(fresh(), 0), first = source.progress!.nextWorldDay;
  const scheduled = source.schedule.FUTURES.filter(game => game.worldDay === first).sort((a, b) => a.simulationKey < b.simulationKey ? -1 : 1)[0]!;
  source.schedule = { KBO: [], FUTURES: [scheduled] };
  const row = history(source);
  row.teams = { [scheduled.homeTeamKey]: { games: Number.MAX_SAFE_INTEGER, W: 0, L: 0, T: 0, R: 0, RA: 0 } };
  source.records = { revision: 1, games: { [row.gameKey]: row } };
  const before = canonicalJson(source), result = advanceKboClubGame(source, source.revision);
  assert.equal(result.stopReason, 'SEASON_REVIEW');
  assert.throws(() => kboClubGameContext(result.game, 'FUTURES'), /INVALID_RECORD_SUM/);
  assert.equal(canonicalJson(source), before);
  const postseason = structuredClone(source);
  postseason.records.games[row.gameKey]!.scope.phase = 'POSTSEASON';
  Object.values(postseason.records.games[row.gameKey]!.batting)[0]!.BB = NaN;
  assert.equal(advanceKboClubGame(postseason, postseason.revision).stopReason, 'SEASON_REVIEW');
});

test('numeric game keys that reorder history force the original full totals validation', () => {
  for (const key of ['0', '4294967294', '4294967295', '01', '-0']) {
    const source = startKboClubSeason(fresh(), 0), first = source.progress!.nextWorldDay;
    const scheduled = source.schedule.FUTURES.filter(game => game.worldDay === first).slice(0, 2).map((game, index) => ({ ...game, simulationKey: index === 0 ? key : 'later' }));
    source.schedule = { KBO: [], FUTURES: scheduled };
    const row = history(source), club = scheduled[0]!.homeTeamKey;
    row.teams = { [club]: { games: Number.MAX_SAFE_INTEGER, W: 0, L: 0, T: 0, R: 0, RA: 0 } };
    const offset = { ...structuredClone(row), gameKey: 'offset', teams: { [club]: { games: -Number.MAX_SAFE_INTEGER, W: 0, L: 0, T: 0, R: 0, RA: 0 } } };
    source.records = { revision: 2, games: { [row.gameKey]: row, offset } };
    assert.doesNotThrow(() => kboClubGameContext(source, 'FUTURES'));
    const before = canonicalJson(source);
    if (key === '0' || key === '4294967294') assert.throws(() => advanceKboClubGame(source, source.revision), /INVALID_RECORD_SUM/);
    else assert.equal(advanceKboClubGame(source, source.revision).stopReason, 'SEASON_REVIEW');
    assert.equal(canonicalJson(source), before);
  }
});
