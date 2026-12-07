import { measureEngine, measureEngineClone } from './engine-timing.js';
import { closeKboClubNpcMilitaryDay } from './kbo-npc-military.js';
import { reconcileSangmuEmergency } from './kbo-sangmu-emergency.js';
import type { KboClubGame } from './kbo-club-game.js';
import { kboClubRosterIssues, validateClubLineup } from './kbo-club-game.js';
import { recommendClubCallup, validateClubBullpen } from './kbo-club-manage.js';
import { KBO_ROSTER_LIMITS } from '@playball/rules';
import type { CompetitionGameWorld, HighSchoolGameContext } from './high-school-game.js';
import { prepareSchoolCompetitionGame, advanceHighSchoolGame, commitSchoolCompetitionGame } from './high-school-game.js';
import { createKboCompetitionGameWorld, projectKboCompetitionGameWorld } from './kbo-game-world.js';
import { closeKboCompetitionDay, createKboDayLedger } from './kbo-day.js';
import type { KboLeagueKey } from './kbo-day.js';
import type { ScheduledGame } from './schedule.js';
import { appendRecordTotals, recordTotals } from './records.js';
import type { GameContribution, RecordTotals } from './records.js';

export type KboClubProgressStop = 'CHUNK_LIMIT' | 'ENGINE_LIMIT' | 'DAY_CLOSED' | 'HEALTH_CHANGE' | 'SEASON_REVIEW' | 'LINEUP_INVALID' | 'BULLPEN_INVALID' | 'ROSTER_BLOCKED' | 'CONTRACT_EXPIRED';
export interface KboClubProgressResult { game: KboClubGame; stopReason: KboClubProgressStop; plateAppearances: number; completedInnings: number; daysClosed: number }
const LEAGUES: readonly KboLeagueKey[] = ['KBO', 'FUTURES'];
const allDays = (g: KboClubGame) => LEAGUES.flatMap(l => g.schedule[l].map(x => x.worldDay));
const assertRevision = (g: KboClubGame, expected: number) => { if (g.schemaVersion !== 1 || g.revision !== expected) throw new RangeError('CLUB_GAME_REVISION_CHANGED'); };

/** PRESEASON_SETUP → SEASON_PROGRESS. Blocking roster problems (35..60, first team 28, positions, injuries) must be fixed first. */
export function startKboClubSeason(source: KboClubGame, expectedRevision: number): KboClubGame {
  assertRevision(source, expectedRevision);
  if (source.phase !== 'PRESEASON_SETUP' || source.days) throw new RangeError('CLUB_SEASON_NOT_READY');
  if (kboClubRosterIssues(source).length) throw new RangeError('CLUB_ROSTER_INVALID');
  return { ...structuredClone(source), phase: 'SEASON_PROGRESS', days: createKboDayLedger(source.world), progress: { nextWorldDay: Math.min(...allDays(source)), pendingGame: null }, revision: source.revision + 1 };
}

/** Server-side AI context for one league: each club rotates its healthy starters by its own games, every unavailable player
 * is excluded, and the lineup is the automatic 41/44 selection (a hand-made lineup is not applied yet). */
export function kboClubGameContext(g: KboClubGame, leagueKey: KboLeagueKey): HighSchoolGameContext {
  return buildKboClubGameContext(g, leagueKey, createKboCompetitionGameWorld(g.world, leagueKey, '',g.sangmu));
}

function buildKboClubGameContext(g: KboClubGame, leagueKey: KboLeagueKey, world: CompetitionGameWorld, season = recordTotals(g.records, { leagueKey, phase: 'REGULAR', seasonKey: g.world.seasonKey })): HighSchoolGameContext {
  const starters: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const club of world.schools) {
    const available = club.roster.filter(k => world.players[k]!.kind === 'PITCHER' && !Object.hasOwn(g.health.injuries, k)).sort();
    const rotation = available.filter(k => world.players[k]!.position === 'SP'), pool = rotation.length ? rotation : available;
    if (pool.length === 0) throw new RangeError('NO_HEALTHY_KBO_PITCHER');
    starters[club.id] = pool[(season.teams[club.id]?.games ?? 0) % pool.length]!;
  }
  // A stored lineup is used for my club's first-team (KBO) games only.
  const manual = leagueKey === 'KBO' && g.lineup ? g.lineup.draft : null;
  if (manual) starters[g.userClubId] = manual.startingPitcher;
  return {
    ...(manual ? { lineupOverrides: { [g.userClubId]: { battingOrder: manual.battingOrder, fielders: manual.fielders, dhKey: manual.dhKey } } } : {}),
    ...(leagueKey === 'KBO' && g.bullpen && !validateClubBullpen(g).length ? { bullpenSlots: { [g.userClubId]: g.bullpen.slots } } : {}),
    difficulty: g.difficulty, unavailableKeys: Object.keys(g.health.injuries).filter(k => Object.hasOwn(world.players, k)), starters, recentBatting: {},
    recentPitchingOuts: Object.fromEntries(Object.entries(season.pitching).map(([k, p]) => [k, p.outs])), traits: {}, approaches: {},
  };
}
const scheduledOnDay = (g: KboClubGame, day: number): { leagueKey: KboLeagueKey; game: ScheduledGame }[] =>
  LEAGUES.flatMap(leagueKey => g.schedule[leagueKey].filter(x => x.worldDay === day).map(game => ({ leagueKey, game })))
    .sort((a, b) => (a.leagueKey === b.leagueKey ? (a.game.simulationKey < b.game.simulationKey ? -1 : 1) : (a.leagueKey < b.leagueKey ? -1 : 1)));

/** Bounded worker like the career one: plays the date's KBO then Futures games for the whole league in safe chunks, closes
 * the day once for every club, and stops when one of my club's players is hurt or recovers (05: 부상 자동 중지). */
export function advanceKboClubGame(source: KboClubGame, expectedRevision: number, maxDays = 1): KboClubProgressResult {
  return advanceKboClubGameStep(source, expectedRevision, maxDays, false);
}

/** Internal host-run step. Only a request's already detached draft may be reused. */
export function advanceKboClubGameStep(source: KboClubGame, expectedRevision: number, maxDays: number, owned: boolean): KboClubProgressResult {
  assertRevision(source, expectedRevision);
  if (source.phase !== 'SEASON_PROGRESS' || !source.days || !source.progress) throw new RangeError('INVALID_CLUB_PHASE');
  if (!Number.isSafeInteger(maxDays) || maxDays < 1 || maxDays > 7) throw new RangeError('INVALID_ADVANCE_DAYS');
  const game = owned ? source : measureEngineClone(source), progress = game.progress!, last = Math.max(...allDays(game)), mine = new Set(game.world.clubs.find(c => c.id === game.userClubId)!.roster);
  const totals = new Map<KboLeagueKey, { value: RecordTotals; additions: GameContribution[] }>();
  let totalsSource = game.records, totalsRevision = game.records.revision, totalsSeason = game.world.seasonKey;
  const context = (leagueKey: KboLeagueKey, world: CompetitionGameWorld) => {
    if (totalsSource !== game.records || totalsRevision !== game.records.revision || totalsSeason !== game.world.seasonKey) totals.clear();
    let cached = totals.get(leagueKey);
    if (!cached) { cached = { value: recordTotals(game.records, { leagueKey, phase: 'REGULAR', seasonKey: game.world.seasonKey }), additions: [] }; totals.set(leagueKey, cached); }
    // Keep the full reader's failure timing: consume additions only at the next preparation.
    for (const row of cached.additions) appendRecordTotals(cached.value, row);
    cached.additions = [];
    cached.value.revision = game.records.revision;
    totalsSource = game.records; totalsRevision = game.records.revision; totalsSeason = game.world.seasonKey;
    return buildKboClubGameContext(game, leagueKey, world, cached.value);
  };
  const days = new Map<number, ReturnType<typeof scheduledOnDay>>();
  const queue = (day: number) => {
    let scheduled = days.get(day);
    if (!scheduled) { scheduled = scheduledOnDay(game, day); days.set(day, scheduled); }
    return scheduled.filter(row => !Object.hasOwn(game.records.games, row.game.simulationKey));
  };
  let sangmuScheduled: boolean | undefined;
  let plateAppearances = 0, completedInnings = 0, daysClosed = 0;
  const finish = (stopReason: KboClubProgressStop): KboClubProgressResult => { game.revision++; return { game, stopReason, plateAppearances, completedInnings, daysClosed }; };
  const block = clubSeasonBlock(game);
  if (block) return finish(block);
  const review = () => { game.phase = 'SEASON_REVIEW'; delete game.progress; return finish('SEASON_REVIEW'); };
  while (plateAppearances < 1000 && completedInnings < 20 && daysClosed < maxDays) {
    const day = progress.nextWorldDay;
    if (day > last) return review();
    if (!progress.pendingGame) {
      if(game.sangmu?.emergency&&(sangmuScheduled??=game.schedule.FUTURES.some(g=>g.homeTeamKey==='SANGMU'||g.awayTeamKey==='SANGMU')))game.sangmu=reconcileSangmuEmergency(game.world,game.sangmu,game.health,day);
      const next = queue(day)[0];
      // 05: validate before every game; an invalid hand-made lineup stops here instead of being replaced silently.
      if (next && next.leagueKey === 'KBO' && (next.game.homeTeamKey === game.userClubId || next.game.awayTeamKey === game.userClubId)) {
        if (game.lineup && validateClubLineup(game, game.lineup.draft).length) return finish('LINEUP_INVALID');
        if (game.bullpen && validateClubBullpen(game).length) return finish('BULLPEN_INVALID');
      }
      if (next) {
        const world = projectKboCompetitionGameWorld(game.world, next.leagueKey, '',game.sangmu);
        progress.pendingGame = { leagueKey: next.leagueKey, job: prepareSchoolCompetitionGame(world, game.records, next.game, context(next.leagueKey, world)) };
      }
    }
    if (progress.pendingGame) {
      const pending = progress.pendingGame, before = pending.job.game, job = advanceHighSchoolGame(pending.job, 1000 - plateAppearances, 20 - completedInnings);
      progress.pendingGame = { leagueKey: pending.leagueKey, job };
      plateAppearances += job.game.playCursor - before.playCursor; completedInnings += job.game.completedInnings - before.completedInnings;
      if (job.stopReason === 'ENGINE_LIMIT') return finish('ENGINE_LIMIT');
      if (job.game.status !== 'FINAL') return finish('CHUNK_LIMIT');
      const scheduled = game.schedule[pending.leagueKey].find(x => x.simulationKey === job.game.input.simulationKey)!;
      // The worker's deep copy already owns every earlier contribution.
      const committed = commitSchoolCompetitionGame(projectKboCompetitionGameWorld(game.world, pending.leagueKey, '',game.sangmu), game.records, job, scheduled, true);
      // Merge only the books this game touched, so another league's earlier pitch XP is never rolled back.
      for (const key of Object.keys(job.game.pitchDevelopment!.players)) {
        const book=structuredClone(committed.world.repertoires[key]!),member=game.sangmu?.members[key],temporary=game.sangmu?.emergency?.entries[key];
        if(member)member.repertoire=book;
        else if(temporary)temporary.repertoire=book;
        else game.world.repertoires[key]=book;
      }
      const row = committed.records.games[scheduled.simulationKey]!;
      const unchangedSource = totalsSource === game.records && totalsRevision === game.records.revision && totalsSeason === game.world.seasonKey;
      const keyIndex = Number(scheduled.simulationKey);
      const reordersHistory = Number.isInteger(keyIndex) && keyIndex >= 0 && keyIndex < 0xFFFFFFFF && String(keyIndex) === scheduled.simulationKey;
      const appended = !committed.duplicate && committed.records.revision === game.records.revision + 1 && !Object.hasOwn(game.records.games, scheduled.simulationKey) && !reordersHistory;
      const regularScope = row.scope.leagueKey === pending.leagueKey && row.scope.seasonKey === totalsSeason && row.scope.phase === 'REGULAR';
      if (!unchangedSource || !appended || !regularScope) totals.clear();
      else totals.get(pending.leagueKey)?.additions.push(row);
      game.records = committed.records; progress.pendingGame = null;
      totalsSource = game.records; totalsRevision = game.records.revision; totalsSeason = game.world.seasonKey;
      if (queue(day).length > 0) continue;
    }
    const closed = measureEngine('dayClose', () => {
      const result = closeKboCompetitionDay(game.world, game.schedule, '', game.records, game.health, game.days!, day,game.sangmu);
      game.world = result.world; game.health = result.health; game.days = result.days; progress.nextWorldDay = day + 1; daysClosed++;
      if(result.sangmu)game.sangmu=result.sangmu;
      closeKboClubNpcMilitaryDay(game,day);
      return result;
    });
    const changed = [...closed.result.injured, ...closed.result.recovered];
    for (const key of changed.filter(k => !mine.has(k))) {
      const clubId = game.world.clubs.find(c => c.roster.includes(key))?.id;
      game.notices = [...(game.notices ?? []), { day, code: 'OTHER_CLUB_HEALTH', playerKey: key, ...(clubId ? { clubId } : {}) }];
    }
    const callup = changed.some(k => mine.has(k)) ? recommendClubCallup(game) : null;
    if (callup) game.notices = [...(game.notices ?? []), { day, code: 'CALLUP_RECOMMENDED', playerKey: callup.injuredKey, candidateKey: callup.candidateKey }];
    if (changed.some(k => mine.has(k))) return progress.nextWorldDay > last ? review() : finish('HEALTH_CHANGE');
  }
  if (progress.nextWorldDay > last) return review();
  return finish(daysClosed >= maxDays ? 'DAY_CLOSED' : 'CHUNK_LIMIT');
}

/** 05: a short roster or a contract that does not cover this season stops play. Other clubs are news only. */
export function clubSeasonBlock(game: Pick<KboClubGame, 'world' | 'userClubId'>): 'ROSTER_BLOCKED' | 'CONTRACT_EXPIRED' | null {
  const club = game.world.clubs.find(c => c.id === game.userClubId)!;
  if (club.roster.length < KBO_ROSTER_LIMITS.minimum || club.roster.length > KBO_ROSTER_LIMITS.maximum) return 'ROSTER_BLOCKED';
  if (club.roster.some(k => game.world.contracts[k]!.seasonKey !== game.world.seasonKey)) return 'CONTRACT_EXPIRED';
  return null;
}
