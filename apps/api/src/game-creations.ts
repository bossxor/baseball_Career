import { createHash } from 'node:crypto';
import { and, count, eq, isNull } from 'drizzle-orm';
import type { Context } from 'hono';
import { gameSaves, profiles, writeSaveState } from '@playball/db';
import type { AppVariables, AuthDb } from './auth.js';
import { createEmptyGameState } from './ui-shell.js';

/** 70: one owner keeps at most this many active saves (creation and restore share the cap). */
export const ACTIVE_SAVE_CAP = 10;
const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/** Save ids are scoped by owner: the same client-chosen id from two users can never name one row. */
export function ownerTag(subject: string): string {
  return createHash('sha256').update(subject).digest('hex').slice(0, 12);
}
export const creationSaveId = (subject: string, creationId: string) => `save_${ownerTag(subject)}_${creationId}`;

function errorBody(
  c: Context<{ Variables: AppVariables }>,
  code: string,
  status: 400 | 409 | 422,
  extra: Record<string, unknown> = {},
) {
  return c.json(
    { code, messageKey: code.toLowerCase().replaceAll('_', '.'), requestId: c.get('requestId'), ...extra },
    status,
  );
}

type SlotDb = Pick<AuthDb, 'select' | 'insert'>;

/** Both writers hold the same owner row through the slot check and save insert. */
export async function lockSaveSlots(tx: SlotDb, subject: string): Promise<void> {
  await tx.insert(profiles).values({ id: subject, displayName: subject }).onConflictDoNothing();
  await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, subject)).for('update');
}

export async function activeSaveCount(db: Pick<AuthDb, 'select'>, subject: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(gameSaves)
    .where(and(eq(gameSaves.ownerId, subject), isNull(gameSaves.deletedAt)));
  return Number(row?.n ?? 0);
}

/**
 * Minimal M3 game creation shell (78 creationId). Full career generation stays M2/M4.
 * Idempotent on owner-scoped creationId; concurrent identical requests resolve to the same save.
 */
export async function postGameCreation(c: Context<{ Variables: AppVariables }>) {
  const db = c.get('db');
  const subject = c.get('subject');

  let body: { creationId?: unknown; mode?: unknown };
  try {
    body = (await c.req.json()) as { creationId?: unknown; mode?: unknown };
  } catch {
    return errorBody(c, 'INVALID_REQUEST', 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.creationId !== 'string' || !ID_PATTERN.test(body.creationId)) {
    return errorBody(c, 'INVALID_REQUEST', 400);
  }
  const mode = body.mode === 'CLUB' ? 'CLUB' : body.mode === 'CAREER' ? 'CAREER' : null;
  if (!mode) return errorBody(c, 'INVALID_REQUEST', 400);

  const creationId = body.creationId;
  const saveId = creationSaveId(subject, creationId);
  const view = (row: { id: string; revision: bigint; mode: string; phase: string }) => ({
    creationId: body.creationId,
    saveId: row.id,
    revision: row.revision.toString(),
    phase: row.phase,
    mode: row.mode,
  });
  return db.transaction(async tx => {
    await lockSaveSlots(tx, subject);
    const [existing] = await tx
      .select({ id: gameSaves.id, revision: gameSaves.revision, mode: gameSaves.mode, phase: gameSaves.phase, deletedAt: gameSaves.deletedAt })
      .from(gameSaves).where(and(eq(gameSaves.id, saveId), eq(gameSaves.ownerId, subject))).limit(1);
    if (existing) {
      if (existing.deletedAt || existing.mode !== mode) return errorBody(c, 'COMMAND_ID_REUSED', 409);
      return c.json(view(existing));
    }
    if (await activeSaveCount(tx, subject) >= ACTIVE_SAVE_CAP) return errorBody(c, 'SAVE_SLOT_REQUIRED', 422);
    const [inserted] = await tx.insert(gameSaves).values({
      id: saveId, ownerId: subject, mode, revision: 0n, phase: 'BOOT',
      summary: { creationId }, state: {},
    }).onConflictDoNothing().returning();
    if (!inserted) return errorBody(c, 'COMMAND_ID_REUSED', 409);
    const stored = await writeSaveState(tx, saveId, 0n, createEmptyGameState(creationId));
    await tx.update(gameSaves).set(stored).where(eq(gameSaves.id, saveId));
    return c.json(view(inserted));
  });
}
