import type { PlayballApi } from './api.js';
import { resolveClientApiBase } from './client-api-base.js';
import { ApiError } from './errors.js';
import type { BackupMeta, BackupSave, RestorePreview, RestoreReceipt } from './backup-model.js';
import type {
  CareerView, ChooseReceipt, ClubCreateRequest, ClubScreen, ClubScreenId, CreationReceipt, CreationRequest, DecisionView, HomeData, PlayScreenId, ProgressMode, SaveSummary,
} from './model.js';

export type HttpApiOptions = {
  baseUrl: string;
  /** Vite DEV only: HTTP is limited to explicit loopback endpoints. */
  allowLocalHttp?: boolean;
  getToken: () => string | Promise<string>;
  /** Abort all outstanding requests and prevent new API calls after session retirement. */
  signal?: AbortSignal;
  /** Called on the first 401 for this adapter/session, never for subsequent stale requests. */
  onUnauthorized?: () => void;
};

type SaveListItem = {
  id: string; mode: 'CAREER' | 'CLUB'; revision: string; phase: string;
  summary: Record<string, unknown>; updatedAt: string;
};

function relativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return '방금';
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}분 전`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}시간 전`;
  return `${Math.floor(ms / 86_400_000)}일 전`;
}

function toSummary(row: SaveListItem): SaveSummary {
  const title = typeof row.summary.displayName === 'string' && row.summary.displayName.trim() ? row.summary.displayName.trim()
    : typeof row.summary.clubId === 'string' ? String(row.summary.clubId)
    : typeof row.summary.name === 'string' ? row.summary.name
    : row.mode === 'CLUB' ? '구단 게임' : '선수 커리어';
  const seasonLabel = typeof row.summary.seasonKey === 'string' ? row.summary.seasonKey : row.mode === 'CLUB' ? '구단' : '고교 3학년';
  return {
    saveId: row.id, mode: row.mode, title, seasonLabel, phaseLabel: row.phase,
    savedAtLabel: relativeTime(row.updatedAt), revision: Number(row.revision),
  };
}

/** M3 HTTP boundary. Default stays fixture; pass `VITE_API_BASE` + token to use this. */
export function createHttpApi(opts: HttpApiOptions): PlayballApi {
  const config = resolveClientApiBase(opts.baseUrl, { dev: opts.allowLocalHttp === true });
  if (config.kind !== 'api') throw new ApiError('INVALID_API_BASE');
  const base = config.baseUrl;
  const revisions = new Map<string, number>();
  // 28: the receipt hash includes expectedRevision, so a retry after a lost response must resend the first value.
  const sentRevision = new Map<string, number>();
  const commandKey = (saveId: string, commandId: string) => JSON.stringify([saveId, commandId]);
  const finishCommand = (saveId: string, commandId: string) => sentRevision.delete(commandKey(saveId, commandId));
  // A replayed receipt (or stale GET) must not overwrite a newer observed revision.
  const rememberRevision = (saveId: string, revision: number) => {
    if (Number.isSafeInteger(revision) && revision >= 0) revisions.set(saveId, Math.max(revision, revisions.get(saveId) ?? 0));
  };
  let unauthorized = false;

  const assertActive = () => { if (opts.signal?.aborted) throw new ApiError('AUTH_REQUIRED'); };
  const headers = async (json = true): Promise<HeadersInit> => {
    assertActive();
    const h: Record<string, string> = { Authorization: `Bearer ${await opts.getToken()}` };
    assertActive();
    if (json) h['Content-Type'] = 'application/json';
    return h;
  };

  const req = async (path: string, init: RequestInit = {}) => {
    assertActive();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ApiError('OFFLINE');
    const res = await fetch(`${base}${path}`, { ...init, redirect: 'error', ...(opts.signal ? { signal: opts.signal } : {}) }).catch(() => {
      assertActive();
      throw new ApiError('OFFLINE');
    });
    assertActive();
    if (res.status === 401) {
      if (!unauthorized) { unauthorized = true; opts.onUnauthorized?.(); }
      throw new ApiError('AUTH_REQUIRED');
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { code?: string; currentRevision?: string };
      assertActive();
      if (body.code === 'REVISION_CONFLICT') {
        const rev = body.currentRevision !== undefined ? Number(body.currentRevision) : undefined;
        throw new ApiError('REVISION_CONFLICT', Number.isFinite(rev) ? rev : undefined);
      }
      throw new ApiError(body.code ?? `HTTP_${res.status}`);
    }
    const body = await res.json();
    assertActive();
    return body;
  };

  const command = async (saveId: string, commandId: string, type: string, payload: unknown) => {
    const key = commandKey(saveId, commandId);
    const expectedRevision = sentRevision.get(key) ?? revisions.get(saveId) ?? 0;
    sentRevision.set(key, expectedRevision);
    try {
      const result = await req(`/api/saves/${encodeURIComponent(saveId)}/commands`, {
        method: 'POST',
        headers: await headers(),
        body: JSON.stringify({ commandId, expectedRevision, type, payload }),
      }) as { revision: string; next?: ChooseReceipt['next'] };
      rememberRevision(saveId, Number(result.revision));
      // Retire only after the whole client action, including readback, succeeds.
      return result;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'REVISION_CONFLICT') {
        // Not applied: the next attempt may use the fresh revision.
        finishCommand(saveId, commandId);
        if (err.currentRevision !== undefined) rememberRevision(saveId, err.currentRevision);
      }
      throw err;
    }
  };

  function readyBackup(value: unknown, saveId: string): BackupMeta {
    const meta = value as Partial<BackupMeta> | null;
    if (!meta || typeof meta.fileId !== 'string' || !meta.fileId || meta.saveId !== saveId || meta.kind !== 'BACKUP' || meta.status !== 'READY' ||
      typeof meta.fileName !== 'string' || typeof meta.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(meta.contentHash) ||
      typeof meta.byteSize !== 'number' || !Number.isSafeInteger(meta.byteSize) || meta.byteSize < 1 ||
      (meta.restorePolicy !== undefined && meta.restorePolicy !== 'INLINE_V1' && meta.restorePolicy !== 'SERVER_RESTORE_REQUIRED') ||
      typeof meta.createdAt !== 'string' || !Number.isFinite(Date.parse(meta.createdAt)) ||
      (meta.expiresAt !== null && (typeof meta.expiresAt !== 'string' || !Number.isFinite(Date.parse(meta.expiresAt))))) throw new ApiError('INVALID_BACKUP_RESPONSE');
    return meta as BackupMeta;
  }

  return {
    privateFiles: {
      async save(saveId): Promise<BackupSave> {
        const row = await req(`/api/saves/${encodeURIComponent(saveId)}`, { headers: await headers(false) }) as SaveListItem;
        if (!row || row.id !== saveId || (row.mode !== 'CAREER' && row.mode !== 'CLUB') || typeof row.revision !== 'string' || !/^\d+$/.test(row.revision) ||
          !row.summary || typeof row.summary !== 'object' || typeof row.updatedAt !== 'string' || !Number.isFinite(Date.parse(row.updatedAt))) throw new ApiError('INVALID_SAVE_RESPONSE');
        return { saveId, mode: row.mode, title: toSummary(row).title, revision: row.revision, updatedAt: row.updatedAt };
      },
      async backups(saveId): Promise<readonly BackupMeta[]> {
        const data = await req(`/api/saves/${encodeURIComponent(saveId)}/backups`, { headers: await headers(false) }) as { items?: unknown[] };
        if (!data || !Array.isArray(data.items)) throw new ApiError('INVALID_BACKUP_RESPONSE');
        return data.items.map(meta => readyBackup(meta, saveId));
      },
      async createBackup(saveId, requestId): Promise<BackupMeta> {
        const data = await req(`/api/saves/${encodeURIComponent(saveId)}/backups`, {
          method: 'POST', headers: await headers(), body: JSON.stringify({ requestId }),
        });
        if (!data || (data as { requestId?: unknown }).requestId !== requestId) throw new ApiError('INVALID_BACKUP_RESPONSE');
        return readyBackup(data, saveId);
      },
      async previewRestore(backupId): Promise<RestorePreview> {
        const data = await req('/api/restores/preview', {
          method: 'POST', headers: await headers(), body: JSON.stringify({ backupId }),
        }) as RestorePreview;
        if (!data || data.backupId !== backupId || typeof data.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(data.contentHash) ||
          typeof data.sourceSaveId !== 'string' || (data.sourceRevision !== null && typeof data.sourceRevision !== 'string') ||
          !Array.isArray(data.supportedVersions) || !data.supportedVersions.every(Number.isSafeInteger) || !Number.isSafeInteger(data.schemaVersion) ||
          typeof data.targetSlotAvailable !== 'boolean' || !Array.isArray(data.blockingReasons) || !data.blockingReasons.every(code => typeof code === 'string')) throw new ApiError('INVALID_BACKUP_RESPONSE');
        return data;
      },
      async activateRestore(preview, restoreRequestId, displayName): Promise<RestoreReceipt> {
        const data = await req('/api/restores', {
          method: 'POST', headers: await headers(), body: JSON.stringify({ restoreRequestId, backupId: preview.backupId, backupHash: preview.contentHash, displayName }),
        }) as RestoreReceipt;
        if (!data || data.status !== 'ACTIVATED' || data.restoreRequestId !== restoreRequestId || data.sourceBackupId !== preview.backupId ||
          typeof data.targetSaveId !== 'string' || !data.targetSaveId || data.targetSaveId === preview.sourceSaveId) throw new ApiError('INVALID_RESTORE_RESPONSE');
        return data;
      },
    },
    async home(): Promise<HomeData> {
      const data = await req('/api/saves', { headers: await headers(false) }) as { items: SaveListItem[] };
      const saves = data.items.map(toSummary);
      for (const s of saves) rememberRevision(s.saveId, s.revision);
      return {
        saves, archiveCount: 0,
        resume: saves[0] ? { saveId: saves[0].saveId, label: saves[0].phaseLabel } : null,
      };
    },
    async career(saveId: string): Promise<CareerView> {
      const data = await req(`/api/saves/${encodeURIComponent(saveId)}/career`, { headers: await headers(false) }) as CareerView & { revision?: string };
      if (data.revision !== undefined) rememberRevision(saveId, Number(data.revision));
      return data;
    },
    async create(request: CreationRequest): Promise<CreationReceipt> {
      const created = await req('/api/game-creations', {
        method: 'POST', headers: await headers(),
        body: JSON.stringify({ creationId: request.commandId, mode: 'CAREER' }),
      }) as { saveId: string; revision: string };
      rememberRevision(created.saveId, Number(created.revision));
      await command(created.saveId, `${request.commandId}:seed`, 'UI_SEED', {
        name: request.name, kind: request.kind, position: request.position,
        throws: request.throws, bats: request.bats, pitchForm: request.pitchForm,
        archetype: request.archetype, focus: [...request.focus],
      });
      finishCommand(created.saveId, `${request.commandId}:seed`);
      return { saveId: created.saveId };
    },
    async act(saveId: string, actionId: string, mode: ProgressMode, commandId: string): Promise<CareerView> {
      if (actionId === 'advance') await command(saveId, commandId, 'UI_ADVANCE', { mode });
      const data = await req(`/api/saves/${encodeURIComponent(saveId)}/career`, { headers: await headers(false) }) as CareerView & { revision?: string };
      if (data.revision !== undefined) rememberRevision(saveId, Number(data.revision));
      if (actionId === 'advance') finishCommand(saveId, commandId);
      return data;
    },
    async decision(saveId: string, screenId: PlayScreenId): Promise<DecisionView> {
      const view = await req(`/api/saves/${encodeURIComponent(saveId)}/screens/${screenId}`, { headers: await headers(false) }) as DecisionView & { revision?: string };
      if (view.revision !== undefined) rememberRevision(saveId, Number(view.revision));
      return view;
    },
    async choose(saveId: string, screenId: PlayScreenId, optionId: string, commandId: string): Promise<ChooseReceipt> {
      const result = await command(saveId, commandId, 'UI_CHOOSE', { screenId, optionId });
      finishCommand(saveId, commandId);
      return { next: result.next ?? { kind: 'career' } };
    },
    async createClub(request: ClubCreateRequest): Promise<CreationReceipt> {
      const created = await req('/api/game-creations', {
        method: 'POST', headers: await headers(),
        body: JSON.stringify({ creationId: request.commandId, mode: 'CLUB' }),
      }) as { saveId: string; revision: string };
      rememberRevision(created.saveId, Number(created.revision));
      await command(created.saveId, `${request.commandId}:club`, 'CLUB_CREATE', {
        worldKey: 'kbo-club', seed: request.commandId, difficulty: 'REALISTIC', clubId: request.clubId,
      });
      finishCommand(created.saveId, `${request.commandId}:club`);
      return { saveId: created.saveId };
    },
    async club(saveId: string, screenId: ClubScreenId, query: { playerKey?: string; gameKey?: string } = {}): Promise<ClubScreen> {
      const params = new URLSearchParams();
      if (query.playerKey) params.set('playerKey', query.playerKey);
      if (query.gameKey) params.set('gameKey', query.gameKey);
      const suffix = params.size ? `?${params}` : '';
      const view = await req(`/api/saves/${encodeURIComponent(saveId)}/screens/${screenId}${suffix}`, { headers: await headers(false) }) as ClubScreen & { revision?: string };
      if (view.revision !== undefined) rememberRevision(saveId, Number(view.revision));
      return view;
    },
    async clubCommand(saveId: string, commandId: string, type: string, payload: Record<string, unknown>, screenId: ClubScreenId = 'S13'): Promise<ClubScreen> {
      await command(saveId, commandId, type, payload);
      const view = await this.club(saveId, screenId);
      finishCommand(saveId, commandId);
      return view;
    },
  };
}
