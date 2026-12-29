/** M7 private file / backup shell (V04 slice). No public share URLs; owner-only download + content hash. */
import { createHash, randomUUID } from 'node:crypto';
import { and, count, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { gameSaves, privateFiles } from '@playball/db';
import type { AppVariables, AuthDb } from './auth.js';

function errorBody(
  c: Context<{ Variables: AppVariables }>,
  code: string,
  status: 400 | 403 | 404 | 413 | 422 | 429,
  extra: Record<string, unknown> = {},
) {
  return c.json(
    { code, messageKey: code.toLowerCase().replaceAll('_', '.'), requestId: c.get('requestId'), ...extra },
    status,
  );
}

/** Client strings are never trusted: wrong type, empty or too long → null (the handler answers 400, never 500). */
export function cleanId(value: unknown, max = 128): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return v.length >= 1 && v.length <= max && /^[A-Za-z0-9._:-]+$/.test(v) ? v : null;
}
function cleanName(value: unknown): string | undefined {
  return typeof value === 'string' ? value.slice(0, 200) : undefined;
}

/** Design 06: serialized, uncompressed game backup limit. */
export const MAX_PRIVATE_FILE_BYTES = 10 * 1024 * 1024;
/** Design 16: at most ten new backup files per owner within a rolling hour. */
export const MAX_BACKUPS_PER_HOUR = 10;
const JSON_MIME = 'application/json; charset=utf-8';

function sha256Hex(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}

export function intactFile(row: Pick<typeof privateFiles.$inferSelect, 'body' | 'byteSize' | 'contentHash' | 'kind' | 'mime'>): boolean {
  const bytes = Buffer.byteLength(row.body, 'utf8');
  return bytes <= MAX_PRIVATE_FILE_BYTES &&
    bytes === row.byteSize &&
    // Current API only creates JSON files. Never serve unexpected stored MIME types.
    (row.kind === 'BACKUP' || row.kind === 'CHRONICLE_JSON') &&
    row.mime === JSON_MIME &&
    sha256Hex(row.body) === row.contentHash;
}

function safeFileName(raw: string): string {
  const cleaned = [...Buffer.from(raw, 'utf8').toString('utf8').normalize('NFC')]
    .map(ch => {
      const code = ch.codePointAt(0) ?? 0;
      if (code < 32 || code === 127 || '\\/:*?"<>|'.includes(ch)) return '_';
      return ch;
    })
    .join('')
    .trim();
  const base = cleaned.length ? [...cleaned].slice(0, 80).join('') : 'backup';
  return base.endsWith('.json') ? base : `${base}.json`;
}

async function loadOwnedSave(c: Context<{ Variables: AppVariables }>, saveId: string, db: Pick<AuthDb, 'select'> = c.get('db')) {
  const subject = c.get('subject');
  const [row] = await db
    .select({
      id: gameSaves.id,
      mode: gameSaves.mode,
      ownerId: gameSaves.ownerId,
      deletedAt: gameSaves.deletedAt,
      revision: gameSaves.revision,
      phase: gameSaves.phase,
      state: gameSaves.state,
      summary: gameSaves.summary,
    })
    .from(gameSaves)
    .where(and(eq(gameSaves.id, saveId), eq(gameSaves.ownerId, subject), isNull(gameSaves.deletedAt)))
    .limit(1);
  if (!row || row.deletedAt || row.ownerId !== subject) return null;
  return row;
}

const metadataColumns = {
  id: privateFiles.id,
  saveId: privateFiles.saveId,
  kind: privateFiles.kind,
  status: privateFiles.status,
  mime: privateFiles.mime,
  byteSize: privateFiles.byteSize,
  contentHash: privateFiles.contentHash,
  fileName: privateFiles.fileName,
  requestId: privateFiles.requestId,
  createdAt: privateFiles.createdAt,
  expiresAt: privateFiles.expiresAt,
};
type FileMeta = Pick<typeof privateFiles.$inferSelect, keyof typeof metadataColumns>;

function metaOf(row: FileMeta) {
  return {
    fileId: row.id,
    saveId: row.saveId,
    kind: row.kind,
    status: row.status,
    mime: row.mime,
    byteSize: row.byteSize,
    contentHash: row.contentHash,
    fileName: row.fileName,
    requestId: row.requestId,
    // A READY legacy file can still require a bounded server restore path.
    // This is metadata classification, not a claim that its body was verified.
    ...(row.kind === 'BACKUP' ? {
      restorePolicy: row.byteSize > MAX_PRIVATE_FILE_BYTES ? 'SERVER_RESTORE_REQUIRED' as const : 'INLINE_V1' as const,
    } : {}),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}

/** POST /api/saves/:id/backups — snapshot current save state; same requestId is idempotent. */
export async function postBackup(c: Context<{ Variables: AppVariables }>) {
  const saveId = c.req.param('id');
  if (!saveId) return errorBody(c, 'INVALID_REQUEST', 400);
  const body = (await c.req.json().catch(() => null)) as { requestId?: string; displayName?: string } | null;
  const requestId = cleanId(body?.requestId);
  if (!requestId) return errorBody(c, 'INVALID_REQUEST', 400);

  const db = c.get('db');
  const subject = c.get('subject');
  // Explicit READ COMMITTED ensures a fresh snapshot after waiting for the owner-row lock.
  return db.transaction(async tx => {
    // The DB owner-row lock serializes quota decisions across API replicas.
    await tx.execute(sql`SELECT id FROM profiles WHERE id = ${subject} FOR UPDATE`);
    const save = await loadOwnedSave(c, saveId, tx);
    if (!save) return errorBody(c, 'SAVE_NOT_FOUND', 404);

    const [prior] = await tx
      .select(metadataColumns)
      .from(privateFiles)
      .where(and(eq(privateFiles.ownerId, subject), eq(privateFiles.requestId, requestId)))
      .limit(1);
    if (prior) {
      if (prior.saveId !== saveId || prior.kind !== 'BACKUP') return errorBody(c, 'REQUEST_ID_CONFLICT', 400);
      return c.json(metaOf(prior));
    }

    // Use database time so process restarts and replica clock skew cannot reset the quota.
    const [quota] = await tx.select({
      n: count(),
      retryAfter: sql<number>`GREATEST(1, CEIL(EXTRACT(EPOCH FROM (MIN(${privateFiles.createdAt}) + interval '1 hour' - now()))))::int`,
    }).from(privateFiles).where(and(
      eq(privateFiles.ownerId, subject),
      eq(privateFiles.kind, 'BACKUP'),
      sql`${privateFiles.createdAt} > now() - interval '1 hour'`,
    ));
    if (quota && Number(quota.n) >= MAX_BACKUPS_PER_HOUR) {
      c.header('Retry-After', String(quota.retryAfter));
      return errorBody(c, 'BACKUP_RATE_LIMITED', 429);
    }

    const snapshot = {
      schemaVersion: 1,
      kind: 'BACKUP' as const,
      saveId: save.id,
      mode: save.mode,
      revision: save.revision.toString(),
      phase: save.phase,
      summary: save.summary,
      state: save.state,
      capturedAt: new Date().toISOString(),
    };
    const payload = `${JSON.stringify(snapshot)}\n`;
    const byteSize = Buffer.byteLength(payload, 'utf8');
    if (byteSize > MAX_PRIVATE_FILE_BYTES) return errorBody(c, 'FILE_TOO_LARGE', 413, {
      actualBytes: byteSize,
      maxInlineBytes: MAX_PRIVATE_FILE_BYTES,
      sourceRevision: save.revision.toString(),
    });
    const contentHash = sha256Hex(payload);
    const fileName = safeFileName(cleanName(body?.displayName) ?? `다시플레이볼_백업_${saveId.slice(0, 8)}`);
    const id = randomUUID();
    const [row] = await tx
      .insert(privateFiles)
      .values({
        id,
        ownerId: subject,
        saveId: save.id,
        kind: 'BACKUP',
        status: 'READY',
        mime: JSON_MIME,
        byteSize,
        contentHash,
        body: payload,
        fileName,
        requestId,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      // A concurrent identical request inserted first: answer with that file, like a replay.
      const [won] = await tx.select(metadataColumns).from(privateFiles).where(and(eq(privateFiles.ownerId, subject), eq(privateFiles.requestId, requestId))).limit(1);
      if (!won || won.saveId !== saveId || won.kind !== 'BACKUP') return errorBody(c, 'REQUEST_ID_CONFLICT', 400);
      return c.json(metaOf(won));
    }
    return c.json(metaOf(row), 201);
  }, { isolationLevel: 'read committed' });
}

/** GET /api/saves/:id/backups */
export async function listBackups(c: Context<{ Variables: AppVariables }>) {
  const saveId = c.req.param('id');
  if (!saveId) return errorBody(c, 'INVALID_REQUEST', 400);
  const db = c.get('db');
  // Listing metadata needs ownership only. Do not load an entire Club state.
  const [owned] = await db.select({ id: gameSaves.id }).from(gameSaves)
    .where(and(eq(gameSaves.id, saveId), eq(gameSaves.ownerId, c.get('subject')), isNull(gameSaves.deletedAt))).limit(1);
  if (!owned) return errorBody(c, 'SAVE_NOT_FOUND', 404);

  const ready = await db
    .select(metadataColumns)
    .from(privateFiles)
    .where(and(
      eq(privateFiles.saveId, saveId),
      eq(privateFiles.ownerId, c.get('subject')),
      eq(privateFiles.kind, 'BACKUP'),
      eq(privateFiles.status, 'READY'),
      or(isNull(privateFiles.expiresAt), gt(privateFiles.expiresAt, new Date())),
    ))
    .orderBy(desc(privateFiles.createdAt))
    .limit(20);
  c.header('Cache-Control', 'private, no-store');
  return c.json({ items: ready.map(metaOf) });
}

type UiState = {
  ui?: {
    protagonist?: { name?: string };
    day?: number;
    phase?: string;
  };
};

/**
 * POST /api/saves/:id/exports/chronicle — 63 JSON export shell (not a game restore file).
 * Idempotent on owner+exportRequestId. Expires in 24h. No ownerSubject/email/secrets in body.
 */
export async function postChronicleExport(c: Context<{ Variables: AppVariables }>) {
  const saveId = c.req.param('id');
  if (!saveId) return errorBody(c, 'INVALID_REQUEST', 400);
  const body = (await c.req.json().catch(() => null)) as {
    exportRequestId?: string;
    format?: string;
    displayName?: string;
  } | null;
  const exportRequestId = cleanId(body?.exportRequestId);
  if (!exportRequestId) return errorBody(c, 'INVALID_REQUEST', 400);
  if (body?.format !== undefined && body.format !== 'JSON') return errorBody(c, 'INVALID_REQUEST', 400);

  const save = await loadOwnedSave(c, saveId);
  if (!save) return errorBody(c, 'SAVE_NOT_FOUND', 404);

  const db = c.get('db');
  const subject = c.get('subject');
  const [prior] = await db
    .select()
    .from(privateFiles)
    .where(and(eq(privateFiles.ownerId, subject), eq(privateFiles.requestId, exportRequestId)))
    .limit(1);
  if (prior) {
    if (prior.saveId !== saveId || prior.kind !== 'CHRONICLE_JSON') return errorBody(c, 'REQUEST_ID_CONFLICT', 400);
    return c.json(metaOf(prior));
  }

  const ui = (save.state as UiState | null)?.ui;
  const playerName = (typeof ui?.protagonist?.name === 'string' && ui.protagonist.name.trim()) || '선수';
  const day = typeof ui?.day === 'number' ? ui.day : 0;
  const momentRef = `moment_${saveId}_d${day}`;
  const exportDoc = {
    exportSchemaVersion: 1,
    presentationVersion: 1,
    kind: 'CHRONICLE_JSON' as const,
    notAGameBackup: true,
    playerDisplayName: playerName,
    scope: 'CAREER',
    createdGameInstant: new Date().toISOString(),
    moments: [
      {
        momentRef,
        type: day === 0 ? 'CREATED' : 'PROGRESS',
        gameInstant: new Date().toISOString(),
        age: null,
        scope: 'CAREER',
        rawStats: { day, phase: ui?.phase ?? save.phase, revision: save.revision.toString() },
        publicEvidenceRef: momentRef,
        userTitle: null,
        userCaption: null,
      },
    ],
  };
  const payload = `${JSON.stringify(exportDoc)}\n`;
  const byteSize = Buffer.byteLength(payload, 'utf8');
  if (byteSize > MAX_PRIVATE_FILE_BYTES) return errorBody(c, 'FILE_TOO_LARGE', 413);
  const contentHash = sha256Hex(payload);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const fileName = safeFileName(cleanName(body?.displayName) ?? `다시플레이볼_${playerName}_연대기`);
  const id = randomUUID();
  const [row] = await db
    .insert(privateFiles)
    .values({
      id,
      ownerId: subject,
      saveId: save.id,
      kind: 'CHRONICLE_JSON',
      status: 'READY',
      mime: JSON_MIME,
      byteSize,
      contentHash,
      body: payload,
      fileName,
      requestId: exportRequestId,
      expiresAt,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    const [won] = await db.select().from(privateFiles).where(and(eq(privateFiles.ownerId, subject), eq(privateFiles.requestId, exportRequestId))).limit(1);
    if (!won || won.saveId !== saveId || won.kind !== 'CHRONICLE_JSON') return errorBody(c, 'REQUEST_ID_CONFLICT', 400);
    return c.json(metaOf(won));
  }
  return c.json(metaOf(row), 201);
}

/**
 * Owner-scoped metadata lookup. Preserve the existing 403/404 distinction
 * without ever fetching a foreign file's metadata or content.
 */
export async function loadOwnedFileMeta(c: Context<{ Variables: AppVariables }>, fileId: string) {
  const db = c.get('db');
  const subject = c.get('subject');
  const [row] = await db.select(metadataColumns).from(privateFiles)
    .where(and(eq(privateFiles.id, fileId), eq(privateFiles.ownerId, subject))).limit(1);
  if (!row) {
    // Only distinguish existence for the legacy 403 contract; no file fields or body.
    const [exists] = await db.select({ id: privateFiles.id }).from(privateFiles)
      .where(eq(privateFiles.id, fileId)).limit(1);
    return exists ? { forbidden: true as const } : { missing: true as const };
  }
  if (row.status !== 'READY') return { missing: true as const };
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return { missing: true as const };
  return { row };
}

/**
 * Materialize inline content only after owner-scoped READY metadata checks.
 * Oversized legacy backups are not corruption: do not fetch their body.
 * A damaged small metadata row must not bypass the cap: PostgreSQL checks the
 * actual UTF-8 text length and metadata consistency before sending any body.
 */
export async function loadInlineFile(c: Context<{ Variables: AppVariables }>, meta: FileMeta) {
  if (!Number.isSafeInteger(meta.byteSize) || meta.byteSize < 1 ||
      !/^[a-f0-9]{64}$/.test(meta.contentHash) || meta.mime !== JSON_MIME ||
      (meta.kind !== 'BACKUP' && meta.kind !== 'CHRONICLE_JSON')) {
    return { corrupt: true as const };
  }
  if (meta.byteSize > MAX_PRIVATE_FILE_BYTES) {
    if (meta.kind === 'BACKUP') return { oversized: true as const, byteSize: meta.byteSize };
    return { corrupt: true as const };
  }
  const [content] = await c.get('db').select({ body: privateFiles.body }).from(privateFiles)
    .where(and(
      eq(privateFiles.id, meta.id),
      eq(privateFiles.ownerId, c.get('subject')),
      eq(privateFiles.kind, meta.kind),
      eq(privateFiles.status, 'READY'),
      eq(privateFiles.mime, meta.mime),
      eq(privateFiles.byteSize, meta.byteSize),
      eq(privateFiles.contentHash, meta.contentHash),
      or(isNull(privateFiles.expiresAt), gt(privateFiles.expiresAt, new Date())),
      sql`octet_length(${privateFiles.body}) = ${meta.byteSize}`,
      sql`octet_length(${privateFiles.body}) <= ${MAX_PRIVATE_FILE_BYTES}`,
    )).limit(1);
  if (!content) {
    if (meta.expiresAt && meta.expiresAt.getTime() <= Date.now()) return { missing: true as const };
    return { corrupt: true as const };
  }
  const row = { ...meta, body: content.body };
  if (!intactFile(row)) return { corrupt: true as const };
  return { row };
}

/** GET /api/files/:fileId — metadata only */
export async function getFileMeta(c: Context<{ Variables: AppVariables }>) {
  const fileId = c.req.param('fileId');
  if (!fileId) return errorBody(c, 'INVALID_REQUEST', 400);
  const found = await loadOwnedFileMeta(c, fileId);
  if ('forbidden' in found) return errorBody(c, 'FORBIDDEN', 403);
  if ('missing' in found) return errorBody(c, 'FILE_NOT_FOUND', 404);
  c.header('Cache-Control', 'private, no-store');
  return c.json(metaOf(found.row));
}

/** GET /api/files/:fileId/content — private download; X-Content-SHA256 for V04 hash check */
export async function downloadFile(c: Context<{ Variables: AppVariables }>) {
  const fileId = c.req.param('fileId');
  if (!fileId) return errorBody(c, 'INVALID_REQUEST', 400);
  const found = await loadOwnedFileMeta(c, fileId);
  if ('forbidden' in found) return errorBody(c, 'FORBIDDEN', 403);
  if ('missing' in found) return errorBody(c, 'FILE_NOT_FOUND', 404);
  const content = await loadInlineFile(c, found.row);
  if ('oversized' in content) return errorBody(c, 'BACKUP_REQUIRES_SERVER_RESTORE', 422, {
    byteSize: content.byteSize, maxInlineBytes: MAX_PRIVATE_FILE_BYTES,
  });
  if ('missing' in content) return errorBody(c, 'FILE_NOT_FOUND', 404);
  if ('corrupt' in content) return errorBody(c, 'BACKUP_INTEGRITY_ERROR', 400);
  const row = content.row;

  // Sanitize legacy stored filenames as well as new filenames, and use RFC 5987 encoding.
  const fileName = safeFileName(row.fileName);
  const asciiFallback = fileName.replace(/[^\x20-\x7E]/g, '_') || 'backup.json';
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
  c.header('Content-Type', row.mime);
  c.header('Cache-Control', 'private, no-store');
  c.header('X-Content-SHA256', row.contentHash);
  c.header('Content-Disposition', `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`);
  return c.body(row.body);
}
