import { and, eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { commandReceipts, gameSaves } from '@playball/db';
import type { AppVariables } from './auth.js';
import { MAX_SAVE_ID_LENGTH } from './game-creations.js';
import { requestHash } from './canonical-json.js';
import { summaryAfterWrite } from './save-summary.js';
import { applyEngineCommand, type CommandBody, type SaveState } from './engine-command.js';

const MAX_DB_REVISION = 9223372036854775807n;
function parseRevision(value: unknown): bigint | null {
  let parsed: bigint;
  if (typeof value === 'bigint') parsed = value;
  else if (typeof value === 'number' && Number.isSafeInteger(value)) parsed = BigInt(value);
  else if (typeof value === 'string' && /^\d{1,19}$/.test(value)) parsed = BigInt(value);
  else return null;
  return parsed >= 0n && parsed <= MAX_DB_REVISION ? parsed : null;
}

function errorBody(
  c: Context<{ Variables: AppVariables }>,
  code: string,
  status: 400 | 404 | 409 | 503,
  extra: Record<string, unknown> = {},
) {
  return c.json(
    { code, messageKey: code.toLowerCase().replaceAll('_', '.'), requestId: c.get('requestId'), ...extra },
    status,
  );
}

type PgRows = { rows: Record<string, unknown>[] };

function firstRow(locked: unknown): Record<string, unknown> | undefined {
  if (locked && typeof locked === 'object' && 'rows' in locked) {
    return (locked as PgRows).rows[0];
  }
  if (Array.isArray(locked)) return locked[0] as Record<string, unknown> | undefined;
  return undefined;
}

export async function postCommand(c: Context<{ Variables: AppVariables }>) {
  const db = c.get('db');
  const saveId = c.req.param('id');
  if (!saveId || saveId.length > MAX_SAVE_ID_LENGTH) return errorBody(c, 'INVALID_REQUEST', 400);

  let body: CommandBody;
  try {
    body = (await c.req.json()) as CommandBody;
  } catch {
    return errorBody(c, 'INVALID_REQUEST', 400);
  }
  if (
    !body ||
    typeof body.commandId !== 'string' ||
    body.commandId.length < 1 ||
    body.commandId.length > 128 ||
    body.commandId.includes('\0') ||
    Buffer.from(body.commandId, 'utf8').toString('utf8') !== body.commandId ||
    typeof body.type !== 'string' ||
    body.type.length < 1 ||
    body.type.length > 64 ||
    body.payload === undefined
  ) {
    return errorBody(c, 'INVALID_REQUEST', 400);
  }
  const expectedRevision = parseRevision(body.expectedRevision);
  if (expectedRevision === null) return errorBody(c, 'INVALID_REQUEST', 400);

  let hash: string;
  try {
    hash = requestHash({ type: body.type, payload: body.payload, expectedRevision });
  } catch {
    return errorBody(c, 'INVALID_REQUEST', 400);
  }
  const subject = c.get('subject');

  try {
    return await db.transaction(async tx => {
      const locked = await tx.execute(
        sql`SELECT id, owner_id, mode, revision, state, summary, deleted_at FROM game_saves WHERE id = ${saveId} AND owner_id = ${subject} AND deleted_at IS NULL FOR UPDATE`,
      );
      const row = firstRow(locked);
      if (!row || row.deleted_at) return errorBody(c, 'SAVE_NOT_FOUND', 404);
      if (String(row.owner_id) !== subject) return errorBody(c, 'SAVE_NOT_FOUND', 404);

      const [existing] = await tx
        .select()
        .from(commandReceipts)
        .where(and(eq(commandReceipts.saveId, saveId), eq(commandReceipts.commandId, body.commandId)))
        .limit(1);
      if (existing) {
        if (existing.requestHash !== hash) return errorBody(c, 'COMMAND_ID_REUSED', 409);
        return c.json(existing.result, 200);
      }

      const currentRevision = BigInt(String(row.revision));
      if (currentRevision !== expectedRevision) {
        return errorBody(c, 'REVISION_CONFLICT', 409, { currentRevision: currentRevision.toString() });
      }

      // Commands can only change their save's persisted mode, never introduce another game's state.
      if ((row.mode === 'CLUB' && !body.type.startsWith('CLUB_')) ||
          (row.mode === 'CAREER' && body.type.startsWith('CLUB_'))) {
        return errorBody(c, 'INVALID_REQUEST', 400);
      }
      if (currentRevision === MAX_DB_REVISION) return errorBody(c, 'REVISION_LIMIT_REACHED', 409);

      let applied;
      try {
        applied = applyEngineCommand((row.state as SaveState) ?? {}, body);
      } catch (err) {
        const code =
          err && typeof err === 'object' && 'code' in err ? String((err as { code: string }).code) : 'INVALID_REQUEST';
        return errorBody(c, code, 400);
      }

      const nextRevision = currentRevision + 1n;
      const result = {
        commandId: body.commandId,
        revision: nextRevision.toString(),
        phase: applied.phase,
        summary: applied.summary,
        eventIds: applied.eventIds,
        nextActions: [] as string[],
        ...(applied.next ? { next: applied.next } : {}),
        result: { gains: applied.summary.gains, discarded: applied.summary.discarded },
      };

      await tx
        .update(gameSaves)
        .set({
          revision: nextRevision,
          phase: applied.phase,
          state: applied.nextState,
          summary: summaryAfterWrite(row.mode === 'CLUB' ? 'CLUB' : 'CAREER', applied.summary, applied.nextState, row.summary),
          updatedAt: new Date(),
        })
        .where(eq(gameSaves.id, saveId));

      await tx.insert(commandReceipts).values({
        saveId,
        commandId: body.commandId,
        requestHash: hash,
        result,
        resultingRevision: nextRevision,
      });

      return c.json(result, 200);
    }, { isolationLevel: 'read committed' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('unique') || msg.includes('duplicate') || msg.includes('UNIQUE')) {
      const [again] = await db
        .select()
        .from(commandReceipts)
        .where(and(eq(commandReceipts.saveId, saveId), eq(commandReceipts.commandId, body.commandId)))
        .limit(1);
      if (again && again.requestHash === hash) return c.json(again.result, 200);
      if (again) return errorBody(c, 'COMMAND_ID_REUSED', 409);
    }
    throw err;
  }
}

export async function getCommand(c: Context<{ Variables: AppVariables }>) {
  const db = c.get('db');
  const saveId = c.req.param('id');
  const commandId = c.req.param('commandId');
  if (!saveId || saveId.length > MAX_SAVE_ID_LENGTH || !commandId || commandId.length > 128) return errorBody(c, 'INVALID_REQUEST', 400);
  const subject = c.get('subject');

  const [save] = await db
    .select({ ownerId: gameSaves.ownerId, deletedAt: gameSaves.deletedAt })
    .from(gameSaves)
    .where(eq(gameSaves.id, saveId))
    .limit(1);
  if (!save || save.deletedAt || save.ownerId !== subject) return errorBody(c, 'SAVE_NOT_FOUND', 404);

  const [receipt] = await db
    .select()
    .from(commandReceipts)
    .where(and(eq(commandReceipts.saveId, saveId), eq(commandReceipts.commandId, commandId)))
    .limit(1);
  if (!receipt) return errorBody(c, 'SAVE_NOT_FOUND', 404);
  return c.json(receipt.result, 200);
}
