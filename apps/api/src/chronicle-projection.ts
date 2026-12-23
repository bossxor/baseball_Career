import type { HighSchoolCareer, KboCareer, UsCareer } from '@playball/engine';

export function safeFileName(raw: string): string {
  const cleaned = [...raw.normalize('NFC')]
    .map(ch => {
      const code = ch.codePointAt(0) ?? 0;
      if (code < 32 || '\\/:*?"<>|'.includes(ch)) return '_';
      return ch;
    })
    .join('')
    .trim();
  const base = cleaned.length ? cleaned.slice(0, 80) : 'backup';
  return base.endsWith('.json') ? base : `${base}.json`;
}

type ChronicleState = {
  career?: HighSchoolCareer | KboCareer | UsCareer;
  ui?: {
    protagonist?: { name?: string };
    day?: number;
    phase?: string;
  };
};

/** Public display fields only. Never copy a save, player, record or metadata object into the file. */
export function projectChronicle(raw: unknown, meta: { phase: string; revision: string; at: string }, displayName?: string) {
  const state = raw as ChronicleState | null;
  const career = state?.career;
  const world = career?.world;
  const playerKey = career && ('protagonistKey' in career ? career.protagonistKey : career.world?.protagonistKey);
  const player = playerKey ? world?.players?.[playerKey] : undefined;
  const playerName = player?.name?.trim() || state?.ui?.protagonist?.name?.trim() || '선수';
  const seasonKey = world?.seasonKey;
  let day = career ? 0 : state?.ui?.day ?? 0;
  for (const game of Object.values(career?.records?.games ?? {})) {
    if (game.scope.seasonKey === seasonKey) day = Math.max(day, game.worldDay);
  }
  const phase = career?.phaseContext?.phase ?? state?.ui?.phase ?? meta.phase;
  const momentRef = 'moment_1';
  const exportDoc = {
    exportSchemaVersion: 1,
    presentationVersion: 1,
    kind: 'CHRONICLE_JSON' as const,
    notAGameBackup: true,
    playerDisplayName: playerName,
    scope: 'CAREER',
    createdGameInstant: meta.at,
    moments: [
      {
        momentRef,
        type: day === 0 ? 'CREATED' : 'PROGRESS',
        gameInstant: meta.at,
        age: player?.age ?? null,
        scope: 'CAREER',
        rawStats: { day, phase, revision: meta.revision, ...(seasonKey ? { seasonKey } : {}) },
        publicEvidenceRef: momentRef,
        userTitle: null,
        userCaption: null,
      },
    ],
  };
  const payload = `${JSON.stringify(exportDoc)}\n`;
  const fileName = safeFileName(displayName ?? `다시플레이볼_${playerName}_연대기`);
  return { fileName, payload };
}
