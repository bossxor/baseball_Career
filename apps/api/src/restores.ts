/** M7 restore preview + activate (70 shell). New saveId; source backup unchanged. */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { gameSaves, profiles } from '@playball/db';
import type { AppVariables } from './auth.js';
import { ACTIVE_SAVE_CAP, activeSaveCount, ownerTag } from './game-creations.js';
import { cleanId, loadInlineFile, loadOwnedFileMeta, MAX_PRIVATE_FILE_BYTES } from './private-files.js';
import { summaryAfterWrite } from './save-summary.js';

const SUPPORTED_SCHEMA = 1;

function errorBody(
  c: Context<{ Variables: AppVariables }>,
  code: string,
  status: 400 | 403 | 404 | 422,
  extra: Record<string, unknown> = {},
) {
  return c.json(
    { code, messageKey: code.toLowerCase().replaceAll('_', '.'), requestId: c.get('requestId'), ...extra },
    status,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

type BackupPayload = {
  schemaVersion?: unknown;
  kind?: unknown;
  saveId?: unknown;
  mode?: unknown;
  revision?: unknown;
  phase?: unknown;
  summary?: unknown;
  state?: unknown;
};

type RestorableBackup = {
  schemaVersion: 1;
  kind: 'BACKUP';
  saveId: string;
  mode?: 'CAREER' | 'CLUB';
  revision: string;
  phase: string;
  summary: Record<string, unknown>;
  state: Record<string, unknown>;
};

function isRestorable(payload: BackupPayload, sourceSaveId: string | null): payload is RestorableBackup {
  return payload.schemaVersion === SUPPORTED_SCHEMA &&
    payload.kind === 'BACKUP' &&
    typeof payload.saveId === 'string' && payload.saveId.length > 0 &&
    (sourceSaveId === null || sourceSaveId === payload.saveId) &&
    (payload.mode === undefined || payload.mode === 'CAREER' || payload.mode === 'CLUB') &&
    typeof payload.revision === 'string' && /^\d{1,19}$/.test(payload.revision) &&
    BigInt(payload.revision) <= 9223372036854775807n &&
    typeof payload.phase === 'string' && payload.phase.length > 0 && payload.phase.length <= 128 &&
    isRecord(payload.summary) && isRecord(payload.state);
}

async function loadOwnedBackup(c: Context<{ Variables: AppVariables }>, backupId: string) {
  const found = await loadOwnedFileMeta(c, backupId);
  if ('forbidden' in found) return { forbidden: true as const };
  if ('missing' in found) return { missing: true as const };
  if (found.row.kind !== 'BACKUP') return { missing: true as const };
  const content = await loadInlineFile(c, found.row);
  if (content.oversized === true) return { oversized: true as const, byteSize: content.byteSize };
  if ('missing' in content) return { missing: true as const };
  if ('corrupt' in content) return { corrupt: true as const };
  const row = content.row;
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.body);
  } catch {
    return { corrupt: true as const };
  }
  if (!isRecord(parsed)) return { corrupt: true as const };
  if (parsed.schemaVersion === SUPPORTED_SCHEMA && !isRestorable(parsed, row.saveId)) {
    return { corrupt: true as const };
  }
  return { row, parsed };
}

/** POST /api/restores/preview */
export async function previewRestore(c: Context<{ Variables: AppVariables }>) {
  const body = (await c.req.json().catch(() => null)) as { backupId?: string } | null;
  const backupId = cleanId(body?.backupId);
  if (!backupId) return errorBody(c, 'INVALID_REQUEST', 400);

  const found = await loadOwnedBackup(c, backupId);
  if ('forbidden' in found) return errorBody(c, 'FORBIDDEN', 403);
  if ('missing' in found) return errorBody(c, 'FILE_NOT_FOUND', 404);
  if ('oversized' in found) return errorBody(c, 'BACKUP_REQUIRES_SERVER_RESTORE', 422, {
    byteSize: found.byteSize, maxInlineBytes: MAX_PRIVATE_FILE_BYTES,
  });
  if ('corrupt' in found) return errorBody(c, 'BACKUP_INTEGRITY_ERROR', 400);

  const schemaVersion = typeof found.parsed.schemaVersion === 'number' ? found.parsed.schemaVersion : 0;
  const supported = schemaVersion === SUPPORTED_SCHEMA;
  const used = await activeSaveCount(c);
  const blockingReasons: string[] = [];
  if (!supported) blockingReasons.push('UNSUPPORTED_BACKUP_VERSION');
  if (used >= ACTIVE_SAVE_CAP) blockingReasons.push('SAVE_SLOT_REQUIRED');

  return c.json({
    backupId,
    contentHash: found.row.contentHash,
    supportedVersions: [SUPPORTED_SCHEMA],
    schemaVersion,
    targetSlotAvailable: used < ACTIVE_SAVE_CAP,
    estimatedRows: 1,
    attachmentsStatus: 'NONE',
    sourceSaveId: typeof found.parsed.saveId === 'string' ? found.parsed.saveId : found.row.saveId,
    sourceRevision: typeof found.parsed.revision === 'string' ? found.parsed.revision : null,
    blockingReasons,
  });
}

/** POST /api/restores — create a new save from READY backup; never mutates source. */
export async function postRestore(c: Context<{ Variables: AppVariables }>) {
  const body = (await c.req.json().catch(() => null)) as {
    restoreRequestId?: string;
    backupId?: string;
    backupHash?: string;
    displayName?: string;
  } | null;
  const restoreRequestId = cleanId(body?.restoreRequestId);
  const backupId = cleanId(body?.backupId);
  const backupHash = cleanId(body?.backupHash, 64);
  const rawName = body?.displayName;
  if (typeof rawName === 'string' && (rawName.includes('\0') || Buffer.from(rawName, 'utf8').toString('utf8') !== rawName)) {
    return errorBody(c, 'INVALID_REQUEST', 400);
  }
  // Preserve complete Unicode code points when truncating a display name.
  const displayName = typeof rawName === 'string' ? [...rawName].slice(0, 200).join('') : null;
  if (!restoreRequestId || !backupId || !backupHash || !/^[a-f0-9]{64}$/.test(backupHash)) return errorBody(c, 'INVALID_REQUEST', 400);

  const found = await loadOwnedBackup(c, backupId);
  if ('forbidden' in found) return errorBody(c, 'FORBIDDEN', 403);
  if ('missing' in found) return errorBody(c, 'FILE_NOT_FOUND', 404);
  if ('oversized' in found) return errorBody(c, 'BACKUP_REQUIRES_SERVER_RESTORE', 422, {
    byteSize: found.byteSize, maxInlineBytes: MAX_PRIVATE_FILE_BYTES,
  });
  if ('corrupt' in found) return errorBody(c, 'BACKUP_INTEGRITY_ERROR', 400);
  if (found.row.contentHash !== backupHash) return errorBody(c, 'BACKUP_INTEGRITY_ERROR', 400);

  const schemaVersion = found.parsed.schemaVersion ?? 0;
  if (schemaVersion !== SUPPORTED_SCHEMA) {
    return errorBody(c, 'UNSUPPORTED_BACKUP_VERSION', 422);
  }

  const parsed = found.parsed;
  if (!isRestorable(parsed, found.row.saveId)) return errorBody(c, 'BACKUP_INTEGRITY_ERROR', 400);

  const db = c.get('db');
  const subject = c.get('subject');
  // Owner-scoped: another user's request id can never name this save.
  const targetSaveId = `save_restore_${ownerTag(subject)}_${restoreRequestId}`;

  // Explicit READ COMMITTED ensures a fresh snapshot after waiting for the owner-row lock.
  return db.transaction(async tx => {
    // Creation and restore take this same owner lock before checking or consuming a slot.
    await tx.insert(profiles).values({ id: subject, displayName: subject }).onConflictDoNothing();
    await tx.execute(sql`SELECT id FROM profiles WHERE id = ${subject} FOR UPDATE`);
    const [existing] = await tx.select({ id: gameSaves.id, state: gameSaves.state })
      .from(gameSaves).where(and(eq(gameSaves.id, targetSaveId), eq(gameSaves.ownerId, subject))).limit(1);
    if (existing) {
      if ((existing.state as { restoredFromBackupId?: string } | null)?.restoredFromBackupId !== backupId) {
        return errorBody(c, 'REQUEST_ID_CONFLICT', 400);
      }
      return c.json({
        restoreRequestId,
        status: 'ACTIVATED',
        targetSaveId: existing.id,
        sourceBackupId: backupId,
      });
    }

    const used = await activeSaveCount(c, tx);
    if (used >= ACTIVE_SAVE_CAP) return errorBody(c, 'SAVE_SLOT_REQUIRED', 422);
    const revision = BigInt(parsed.revision);
    const phase = parsed.phase;
    // Backups made before the mode field existed restore as career saves.
    const mode = parsed.mode ?? 'CAREER';
    const state = { ...parsed.state, restoredFromBackupId: backupId, restoreRequestId };
    const summary = summaryAfterWrite(mode, parsed.summary, state, { displayName });

    const [inserted] = await tx.insert(gameSaves).values({
      id: targetSaveId,
      ownerId: subject,
      mode,
      revision,
      phase,
      summary,
      state,
    }).onConflictDoNothing().returning();
    // Never report activation after a conflicting insert (including a colliding owner tag).
    if (!inserted) return errorBody(c, 'REQUEST_ID_CONFLICT', 400);

    return c.json({
      restoreRequestId,
      status: 'ACTIVATED',
      targetSaveId,
      sourceBackupId: backupId,
      revision: revision.toString(),
      phase,
      nonce: randomUUID(),
    }, 201);
  }, { isolationLevel: 'read committed' });
}
