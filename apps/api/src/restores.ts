/** M7 restore preview + activate (70 shell). New saveId; source backup unchanged. */
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { Context } from 'hono';
import { gameSaves, privateFiles, readSaveState, writeSaveState } from '@playball/db';
import type { AppVariables } from './auth.js';
import { ACTIVE_SAVE_CAP, activeSaveCount, lockSaveSlots, ownerTag } from './game-creations.js';
import { cleanId } from './private-files.js';
import { readOwnedSave } from './save-state.js';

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

function sha256Hex(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}

const restoreSaveId = (subject: string, job: string) => `save_restore_${ownerTag(subject)}_${job}`;
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

type BackupV1 = {
  schemaVersion: 1; kind: 'BACKUP'; saveId: string; mode?: 'CLUB' | 'CAREER'; revision: string;
  phase: string; summary: Record<string, unknown>; state: Record<string, unknown>;
};

/** Old v1 files may omit mode; no v1 writer omits actual game state. */
function isBackupV1(v: Record<string, unknown>, source: string | null): v is BackupV1 {
  return v.schemaVersion === 1 && v.kind === 'BACKUP' && typeof v.saveId === 'string' && !!v.saveId
    && (source === null || v.saveId === source)
    && (v.mode === undefined || v.mode === 'CLUB' || v.mode === 'CAREER')
    && typeof v.revision === 'string' && /^(0|[1-9]\d{0,18})$/.test(v.revision)
    && BigInt(v.revision) <= 9223372036854775807n
    && typeof v.phase === 'string' && !!v.phase && isRecord(v.summary) && isRecord(v.state);
}

async function loadOwnedBackup(c: Context<{ Variables: AppVariables }>, backupId: string) {
  const db = c.get('db');
  const subject = c.get('subject');
  const [row] = await db.select().from(privateFiles).where(eq(privateFiles.id, backupId)).limit(1);
  if (!row) return { missing: true as const };
  if (row.ownerId !== subject) return { forbidden: true as const };
  if (row.kind !== 'BACKUP' || row.status !== 'READY') return { missing: true as const };
  if (Buffer.byteLength(row.body, 'utf8') !== row.byteSize || sha256Hex(row.body) !== row.contentHash) return { corrupt: true as const };
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.body);
  } catch {
    return { corrupt: true as const };
  }
  if (!isRecord(parsed) || !Number.isSafeInteger(parsed.schemaVersion)) return { corrupt: true as const };
  if (parsed.schemaVersion !== SUPPORTED_SCHEMA) return { row, unsupported: parsed.schemaVersion as number };
  if (!isBackupV1(parsed, row.saveId)) return { corrupt: true as const };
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
  if ('corrupt' in found) return errorBody(c, 'BACKUP_INTEGRITY_ERROR', 400);

  const schemaVersion = 'unsupported' in found ? found.unsupported : found.parsed.schemaVersion;
  const supported = schemaVersion === SUPPORTED_SCHEMA;
  const used = await activeSaveCount(c.get('db'), c.get('subject'));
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
    sourceSaveId: found.parsed?.saveId ?? found.row.saveId,
    sourceRevision: found.parsed?.revision ?? null,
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
  const displayName = typeof body?.displayName === 'string' ? body.displayName.slice(0, 200) : null;
  if (!restoreRequestId || !backupId || !backupHash) return errorBody(c, 'INVALID_REQUEST', 400);

  const found = await loadOwnedBackup(c, backupId);
  if ('forbidden' in found) return errorBody(c, 'FORBIDDEN', 403);
  if ('missing' in found) return errorBody(c, 'FILE_NOT_FOUND', 404);
  if ('corrupt' in found) return errorBody(c, 'BACKUP_INTEGRITY_ERROR', 400);
  if (found.row.contentHash !== backupHash) return errorBody(c, 'BACKUP_INTEGRITY_ERROR', 400);

  if ('unsupported' in found) {
    return errorBody(c, 'UNSUPPORTED_BACKUP_VERSION', 422);
  }

  const db = c.get('db');
  const subject = c.get('subject');
  const targetSaveId = restoreSaveId(subject, restoreRequestId);
  const snapshot = found.parsed;
  const revision = BigInt(snapshot.revision);
  return db.transaction(async tx => {
    await lockSaveSlots(tx, subject);
    // Replaying a committed job must still work when that restore used the last slot.
    const [existing] = await tx.select().from(gameSaves)
      .where(and(eq(gameSaves.id, targetSaveId), eq(gameSaves.ownerId, subject))).limit(1).for('share');
    const receipt = { restoreRequestId, status: 'ACTIVATED', targetSaveId, sourceBackupId: backupId };
    if (existing) {
      if (existing.deletedAt) return errorBody(c, 'REQUEST_ID_CONFLICT', 400);
      if (existing.activation) {
        if (existing.activation.kind !== 'RESTORE' || existing.activation.requestId !== restoreRequestId || existing.activation.backupId !== backupId) {
          return errorBody(c, 'REQUEST_ID_CONFLICT', 400);
        }
        return c.json(receipt);
      }
      // Before migration 0004, provenance was embedded inside the game.
      const state = await readSaveState(tx, existing.id, existing.revision, existing.state, existing.stateFormat);
      if (!isRecord(state) || state.restoredFromBackupId !== backupId) return errorBody(c, 'REQUEST_ID_CONFLICT', 400);
      return c.json(receipt);
    }
    if (await activeSaveCount(tx, subject) >= ACTIVE_SAVE_CAP) return errorBody(c, 'SAVE_SLOT_REQUIRED', 422);
    const [inserted] = await tx.insert(gameSaves).values({
      id: targetSaveId, ownerId: subject, mode: snapshot.mode ?? 'CAREER',
      revision, phase: snapshot.phase,
      activation: { kind: 'RESTORE', requestId: restoreRequestId, backupId, revision: snapshot.revision, phase: snapshot.phase },
      summary: { ...snapshot.summary, restoredFrom: backupId, displayName }, state: {},
    }).onConflictDoNothing().returning();
    if (!inserted) return errorBody(c, 'REQUEST_ID_CONFLICT', 400);
    const stored = await writeSaveState(tx, targetSaveId, revision, snapshot.state);
    await tx.update(gameSaves).set(stored).where(eq(gameSaves.id, targetSaveId));
    return c.json({ ...receipt, revision: snapshot.revision, phase: snapshot.phase, nonce: randomUUID() }, 201);
  });
}

/** POST is synchronous: only a committed activation can be recovered. */
export async function getRestore(c: Context<{ Variables: AppVariables }>) {
  const restoreRequestId = cleanId(c.req.param('jobId'));
  if (!restoreRequestId) return errorBody(c, 'INVALID_REQUEST', 400);
  const subject = c.get('subject');
  const db = c.get('db'), id = restoreSaveId(subject, restoreRequestId);
  const [meta] = await db.select({ activation: gameSaves.activation }).from(gameSaves)
    .where(and(eq(gameSaves.id, id), eq(gameSaves.ownerId, subject), isNull(gameSaves.deletedAt))).limit(1);
  if (!meta) return errorBody(c, 'RESTORE_NOT_FOUND', 404);
  if (meta.activation?.kind === 'RESTORE' && meta.activation.requestId === restoreRequestId) {
    return c.json({ restoreRequestId, status: 'ACTIVATED', targetSaveId: id, sourceBackupId: meta.activation.backupId });
  }
  const row = await readOwnedSave(db, subject, id);
  if (!row || !isRecord(row.state) || row.state.restoreRequestId !== restoreRequestId || typeof row.state.restoredFromBackupId !== 'string') {
    return errorBody(c, 'RESTORE_NOT_FOUND', 404);
  }
  return c.json({ restoreRequestId, status: 'ACTIVATED', targetSaveId: row.id, sourceBackupId: row.state.restoredFromBackupId });
}
