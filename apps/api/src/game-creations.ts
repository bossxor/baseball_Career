import { createHash, randomUUID } from 'node:crypto';
import { and, count, eq, isNull } from 'drizzle-orm';
import type { Context } from 'hono';
import { gameSaves, profiles, writeSaveState } from '@playball/db';
import { RULES_VERSION } from '@playball/rules';
import { requestHash } from './canonical-json.js';
import { executeCommandTransaction } from './commands.js';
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
  status: 400 | 404 | 409 | 422,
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

type CreationInput = { creationId?: unknown; mode?: unknown; creationSchemaVersion?: unknown; rulesVersion?: unknown; payload?: unknown };
type CreationRow = Pick<typeof gameSaves.$inferSelect, 'id' | 'mode' | 'revision' | 'phase' | 'activation' | 'deletedAt'>;
const creationColumns = { id: gameSaves.id, mode: gameSaves.mode, revision: gameSaves.revision,
  phase: gameSaves.phase, activation: gameSaves.activation, deletedAt: gameSaves.deletedAt };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function creationView(row: CreationRow, creationId: string) {
  const receipt = row.activation;
  if (receipt?.kind === 'CREATE') {
    return { creationId, saveId: row.id, mode: row.mode, revision: receipt.revision, phase: receipt.phase,
      status: 'SUCCEEDED', stage: 'ACTIVATED', initialized: true };
  }
  return { creationId, saveId: row.id, mode: row.mode, revision: row.revision.toString(), phase: row.phase };
}

// Do not return a normal response inside the transaction after the temporary row has been written.
class ActivationFailure extends Error {
  constructor(readonly code: string, readonly status: 400 | 404 | 409) { super(code); }
}

/** v2 publishes the chosen school/club and the receipt together. Legacy requests without a payload still open BOOT. */
export async function postGameCreation(c: Context<{ Variables: AppVariables }>) {
  const db = c.get('db'), subject = c.get('subject');
  const body = await c.req.json().catch(() => null) as CreationInput | null;
  if (!record(body) || typeof body.creationId !== 'string' || !ID_PATTERN.test(body.creationId)
      || (body.mode !== 'CAREER' && body.mode !== 'CLUB')) return errorBody(c, 'INVALID_REQUEST', 400);
  const { creationId, mode, payload } = body;
  const bundled = 'payload' in body || 'creationSchemaVersion' in body || 'rulesVersion' in body;
  if (bundled && (body.creationSchemaVersion !== 2 || body.rulesVersion !== RULES_VERSION)) {
    return errorBody(c, 'CREATION_VERSION_MISMATCH', 400);
  }
  if (bundled && (!record(payload) || (mode === 'CLUB'
      && (typeof payload.clubId !== 'string' || Object.keys(payload).length !== 1)))) {
    return errorBody(c, 'INVALID_REQUEST', 400);
  }
  const hash = bundled ? requestHash({ type: `CREATE:${mode}:2:${RULES_VERSION}`, payload, expectedRevision: 0 }) : null;
  const saveId = creationSaveId(subject, creationId);
  try {
    return await db.transaction(async tx => {
      await lockSaveSlots(tx, subject);
      const [existing] = await tx.select(creationColumns).from(gameSaves)
        .where(and(eq(gameSaves.id, saveId), eq(gameSaves.ownerId, subject))).limit(1);
      if (existing) {
        if (existing.deletedAt || existing.mode !== mode || (hash !== null &&
            (existing.activation?.kind !== 'CREATE' || existing.activation.requestHash !== hash))) {
          return errorBody(c, existing.deletedAt && bundled ? 'SAVE_DELETED' : bundled ? 'CREATION_ID_REUSED' : 'COMMAND_ID_REUSED', 409);
        }
        return c.json(creationView(existing, creationId));
      }
      if (await activeSaveCount(tx, subject) >= ACTIVE_SAVE_CAP) return errorBody(c, 'SAVE_SLOT_REQUIRED', 422);
      const [inserted] = await tx.insert(gameSaves).values({ id: saveId, ownerId: subject, mode, revision: 0n,
        phase: 'BOOT', summary: { creationId }, state: {} }).onConflictDoNothing().returning();
      if (!inserted) return errorBody(c, 'COMMAND_ID_REUSED', 409);
      const stored = await writeSaveState(tx, saveId, 0n, createEmptyGameState(creationId));
      await tx.update(gameSaves).set(stored).where(eq(gameSaves.id, saveId));
      if (hash === null) return c.json(creationView(inserted, creationId));
      const executed = await executeCommandTransaction(tx, { saveId, subject, command: {
        commandId: 'initial-create', expectedRevision: 0, type: mode === 'CAREER' ? 'CAREER_SCHOOL_CREATE' : 'CLUB_CREATE',
        payload: mode === 'CAREER' ? payload : { ...(payload as {clubId: string}), worldKey: 'kbo-club', seed: randomUUID(), difficulty: 'REALISTIC' },
      } });
      if (executed.status !== 200) throw new ActivationFailure(executed.code, executed.status);
      const activation = { kind: 'CREATE' as const, requestId: creationId, requestHash: hash,
        revision: executed.result.revision, phase: executed.result.phase };
      await tx.update(gameSaves).set({ activation }).where(eq(gameSaves.id, saveId));
      return c.json(creationView({ ...inserted, activation }, creationId));
    });
  } catch (err) {
    if (err instanceof ActivationFailure) return errorBody(c, err.code, err.status);
    throw err;
  }
}

/** Recover the exact durable create receipt after a lost response, without hydrating the roster. */
export async function getGameCreation(c: Context<{ Variables: AppVariables }>) {
  const subject = c.get('subject'), creationId = c.req.param('creationId');
  if (!creationId || !ID_PATTERN.test(creationId)) return errorBody(c, 'INVALID_REQUEST', 400);
  const [row] = await c.get('db').select(creationColumns).from(gameSaves).where(and(
    eq(gameSaves.id, creationSaveId(subject, creationId)), eq(gameSaves.ownerId, subject), isNull(gameSaves.deletedAt))).limit(1);
  if (!row || row.activation?.kind !== 'CREATE' || row.activation.requestId !== creationId) return errorBody(c, 'CREATION_NOT_FOUND', 404);
  return c.json(creationView(row, creationId));
}
