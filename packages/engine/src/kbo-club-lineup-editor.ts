import { FIELD_POSITIONS } from './lineup.js';
import { autoClubLineup, validateClubLineup, type ClubLineupDraft, type KboClubGame } from './kbo-club-game.js';

const positions = [...FIELD_POSITIONS, 'DH'] as const;
const record = (value:unknown):value is Record<string,unknown> => !!value && typeof value==='object' && !Array.isArray(value);
export function isClubLineupDraft(value:unknown):value is ClubLineupDraft {
  if (!record(value) || !record(value.fielders)) return false;
  const f=value.fielders;
  return Array.isArray(value.battingOrder) && value.battingOrder.every(key=>typeof key==='string')
    && typeof value.dhKey==='string' && typeof value.startingPitcher==='string' && FIELD_POSITIONS.every(pos=>typeof f[pos]==='string');
}
const blank: ClubLineupDraft = {
  battingOrder: [], startingPitcher: '', dhKey:'',
  fielders: {C:'','1B':'','2B':'','3B':'',SS:'',LF:'',CF:'',RF:''},
};

/** Project each candidate with the existing write-side lineup validator. Duplicates and order
 * are properties of the completed draft and are still validated at submission time. */
export function clubLineupEditor(game: KboClubGame) {
  const club = game.world.clubs.find(c => c.id === game.userClubId)!;
  let auto: ClubLineupDraft | null = null;
  try { auto = autoClubLineup(game); }
  catch (error) {
    if (!(error instanceof RangeError) || !['ROSTER_INVALID: no legal field lineup','NO_HEALTHY_KBO_PITCHER'].includes(error.message)) throw error;
  }
  const draft = game.lineup?.draft ?? auto;
  const base = draft ?? blank;
  const names = club.firstTeam.map(key => ({key, name:game.world.players[key]!.name, position:game.world.players[key]!.position, injured:Object.hasOwn(game.health.injuries,key)}));
  const options: Record<string,string[]> = {};
  for (const position of positions) {
    options[position] = club.firstTeam.filter(key => {
      const sample = position === 'DH' ? {...base,dhKey:key} : {...base,fielders:{...base.fielders,[position]:key}};
      return !validateClubLineup(game,sample).some(issue =>
        issue.position === position && (issue.code==='INJURED' || issue.code==='NOT_FIRST_TEAM' || issue.code==='LEFT_THROW_BLOCKED'));
    });
  }
  const starters = club.firstTeam.filter(key => !validateClubLineup(game,{...base,startingPitcher:key}).some(issue =>
    issue.code==='STARTER_NOT_PITCHER' || issue.code==='STARTER_MUST_BE_SP' || (issue.position==='SP' && issue.code==='INJURED')));
  return {gameRevision:game.revision, saved:!!game.lineup, canAuto:!!auto, draft, positions, names, options, starters};
}
