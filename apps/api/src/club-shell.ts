import { applyKboClubAdvanceCommand, applyKboClubCommand, kboClubScreen, type ClubScreenView, type KboClubProgressStop } from '@playball/engine';
import type { KboClubGame } from '@playball/engine';
import type { AppliedCommand, CommandBody, SaveState } from './engine-command.js';

function codeOf(err: unknown): never {
  const code = err instanceof Error ? err.message : 'INVALID_REQUEST';
  throw Object.assign(new Error(code), { code });
}

export function readClubGame(state: SaveState): KboClubGame | null {
  const club = state.club;
  if (!club || typeof club !== 'object') return null;
  return club as KboClubGame;
}

type ClubAdvanceProgress = {
  stopReason: KboClubProgressStop; daysClosed: number; plateAppearances: number;
  completedInnings: number; nextWorldDay: number | null; gameRevision: number;
};
const PROGRESS_STOPS = new Set<KboClubProgressStop>(['CHUNK_LIMIT', 'ENGINE_LIMIT', 'DAY_CLOSED', 'HEALTH_CHANGE', 'SEASON_REVIEW', 'LINEUP_INVALID', 'BULLPEN_INVALID', 'ROSTER_BLOCKED', 'CONTRACT_EXPIRED']);
const countInRange = (value: unknown, max: number) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

/** Older backups/saves are valid without this optional receipt; never infer a completed day from HTTP success. */
function advanceProgressOf(state: SaveState, game: KboClubGame): ClubAdvanceProgress | undefined {
  const progress = state.lastClubAdvance as Partial<ClubAdvanceProgress> | undefined | null;
  if (!progress || !PROGRESS_STOPS.has(progress.stopReason as KboClubProgressStop) ||
    progress.gameRevision !== game.revision || progress.nextWorldDay !== (game.progress?.nextWorldDay ?? null) ||
    !countInRange(progress.daysClosed, 7) || !countInRange(progress.plateAppearances, 1000) || !countInRange(progress.completedInnings, 20)) return undefined;
  return progress as ClubAdvanceProgress;
}

/** Stores the club game on the save document. Save revision stays the M3 receipt revision. */
export function applyClubSave(state: SaveState, command: CommandBody): AppliedCommand {
  let next: KboClubGame;
  let progress: ClubAdvanceProgress | undefined;
  try {
    if (command.type === 'CLUB_ADVANCE') {
      const advanced = applyKboClubAdvanceCommand(readClubGame(state), command.payload);
      next = advanced.game;
      progress = { stopReason: advanced.stopReason, daysClosed: advanced.daysClosed, plateAppearances: advanced.plateAppearances,
        completedInnings: advanced.completedInnings, nextWorldDay: next.progress?.nextWorldDay ?? null, gameRevision: next.revision };
    } else next = applyKboClubCommand(readClubGame(state), { type: command.type, payload: command.payload });
  } catch (err) {
    codeOf(err);
  }
  const nextState: SaveState = { ...state, schemaVersion: state.schemaVersion ?? 1, club: next! };
  // A non-advance mutation supersedes an old report; don't present obsolete blockers.
  if (progress) nextState.lastClubAdvance = progress;
  else delete nextState.lastClubAdvance;
  return {
    nextState,
    summary: { type: command.type, clubId: next!.userClubId, seasonKey: next!.world.seasonKey, phase: next!.phase, gameRevision: next!.revision,
      ...(progress ? { advanceProgress: progress } : {}) },
    eventIds: [],
    phase: next!.phase,
  };
}

export function clubScreenOf(state: SaveState, screenId: string, query: { playerKey?: string; gameKey?: string }): ClubScreenView & { advanceProgress?: ClubAdvanceProgress; advanceBlocked?: 'ENGINE_LIMIT' } {
  const game = readClubGame(state);
  if (!game || game.schemaVersion !== 1) codeOf(new Error('CLUB_NOT_CREATED'));
  try {
    const view = kboClubScreen(game!, screenId, query);
    const progress = screenId === 'S13' ? advanceProgressOf(state, game!) : undefined;
    // Older saves can already contain a hard-stopped job even without a UI receipt.
    const hardStop = screenId === 'S13' && game!.progress?.pendingGame?.job.stopReason === 'ENGINE_LIMIT';
    if (!progress && !hardStop) return view;
    const commands = hardStop || progress?.stopReason === 'ENGINE_LIMIT'
      // A hard engine safety stop is not a normal resumable chunk boundary.
      ? view.commands.filter(command => command.type !== 'CLUB_ADVANCE')
      : progress?.stopReason === 'CHUNK_LIMIT'
        ? view.commands.map(command => command.type === 'CLUB_ADVANCE' ? { ...command, label: '당일 계속 진행' } : command)
        : view.commands;
    return { ...view, ...(progress ? { advanceProgress: progress } : {}), ...(hardStop ? { advanceBlocked: 'ENGINE_LIMIT' as const } : {}), commands };
  } catch (err) {
    codeOf(err);
  }
}
