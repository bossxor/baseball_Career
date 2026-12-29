import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { createTestDb, gameSaves, privateFiles, seedAllowedSubject, seedSave } from '@playball/db';
import { createApp } from '../src/app.js';
import { requestHash } from '../src/canonical-json.js';
import { MAX_PRIVATE_FILE_BYTES } from '../src/private-files.js';
import { json } from './json.js';

const A = 'security-owner-a';
const B = 'security-owner-b';
const headers = (subject = A) => ({ Authorization: `Bearer dev:${subject}`, 'Content-Type': 'application/json' });
const hash = (body: string) => createHash('sha256').update(body, 'utf8').digest('hex');
const post = (app: ReturnType<typeof createApp>, path: string, body: unknown, subject = A) =>
  app.request(path, { method: 'POST', headers: headers(subject), body: JSON.stringify(body) });

async function fresh() {
  const { db, client } = await createTestDb();
  await seedAllowedSubject(db, A);
  await seedAllowedSubject(db, B);
  await seedSave(db, { id: 'source', ownerId: A });
  return { db, client, app: createApp({ db, auth: { allowDevBearer: true } }) };
}

const file = (id: string, body: string, ownerId = A) => ({
  id, ownerId, saveId: 'source', requestId: id, kind: 'BACKUP' as const, status: 'READY' as const,
  mime: 'application/json; charset=utf-8', byteSize: Buffer.byteLength(body, 'utf8'),
  contentHash: hash(body), body, fileName: 'backup.json',
});
const snapshot = { schemaVersion: 1, kind: 'BACKUP', saveId: 'source', mode: 'CAREER', revision: '0', phase: 'BOOT', state: {}, summary: {} };

test('backup listing filters private file owner, hides expired rows, and validates download metadata and names', async t => {
  const { db, client, app } = await fresh();
  t.after(() => client.close());
  const body = JSON.stringify(snapshot);
  // DB permits inconsistent ownership because save_id and owner_id are independent FKs.
  await db.insert(privateFiles).values([
    file('foreign', body, B),
    { ...file('expired', body), expiresAt: new Date(0) },
    { ...file('wrong-size', body), byteSize: 1 },
    { ...file('wrong-mime', body), mime: 'text/html' },
  ]);
  const result = await app.request('/api/saves/source/backups', { headers: headers() });
  assert.equal(result.status, 200);
  const { items } = await json<{items: {fileId: string}[]}>(result);
  assert.deepEqual(items.map(item => item.fileId).sort(), ['wrong-mime', 'wrong-size']);
  assert.equal(result.headers.get('Cache-Control'), 'private, no-store');
  for (const id of ['wrong-mime', 'wrong-size']) {
    const dl = await app.request(`/api/files/${id}/content`, { headers: headers() });
    assert.equal(dl.status, 400);
    assert.equal((await json<{code: string}>(dl)).code, 'BACKUP_INTEGRITY_ERROR');
  }
  const made = await post(app, '/api/saves/source/backups', { requestId: 'unicode', displayName: "a".repeat(79) + '😀' });
  assert.equal(made.status, 201);
  const meta = await json<{fileId: string; fileName: string}>(made);
  assert.match(meta.fileName, /😀\.json$/u);
  const dl = await app.request(`/api/files/${meta.fileId}/content`, { headers: headers() });
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('Content-Disposition') ?? '', /%F0%9F%98%80\.json/);
});

test('restore rejects valid-hash but malformed backups, expired backups and unsupported versions', async t => {
  const { db, client, app } = await fresh();
  t.after(() => client.close());
  const cases = [
    null, [], {...snapshot, state: []}, {...snapshot, saveId: 'not-source'},
    {...snapshot, revision: '9223372036854775808'}, {...snapshot, mode: 'WRONG'},
  ];
  for (const [i, value] of cases.entries()) {
    const body = JSON.stringify(value);
    const backupId = `bad-${i}`;
    await db.insert(privateFiles).values(file(backupId, body));
    const preview = await post(app, '/api/restores/preview', { backupId });
    assert.equal(preview.status, 400, backupId);
    assert.equal((await json<{code: string}>(preview)).code, 'BACKUP_INTEGRITY_ERROR');
    const restore = await post(app, '/api/restores', { restoreRequestId: backupId, backupId, backupHash: hash(body) });
    assert.equal(restore.status, 400, backupId);
  }
  const validBody = JSON.stringify(snapshot);
  await db.insert(privateFiles).values({ ...file('expired', validBody), expiresAt: new Date(0) });
  assert.equal((await post(app, '/api/restores/preview', { backupId: 'expired' })).status, 404);
  assert.equal((await post(app, '/api/restores', { restoreRequestId: 'expired', backupId: 'expired', backupHash: hash(validBody) })).status, 404);
  const futureBody = JSON.stringify({...snapshot, schemaVersion: 2});
  await db.insert(privateFiles).values(file('future', futureBody));
  const preview = await post(app, '/api/restores/preview', { backupId: 'future' });
  assert.equal(preview.status, 200);
  assert.deepEqual((await json<{blockingReasons: string[]}>(preview)).blockingReasons, ['UNSUPPORTED_BACKUP_VERSION']);
  assert.equal((await post(app, '/api/restores', { restoreRequestId: 'future', backupId: 'future', backupHash: hash(futureBody) })).status, 422);
  const saves = await db.select().from(gameSaves).where(eq(gameSaves.ownerId, A));
  assert.equal(saves.length, 1);
});

test('backup exceeding the design 10 MiB serialized limit is not stored', async t => {
  const { db, client, app } = await fresh();
  t.after(() => client.close());
  await db.update(gameSaves).set({state: {payload: '한'.repeat(Math.floor(MAX_PRIVATE_FILE_BYTES / 3) + 1)}}).where(eq(gameSaves.id, 'source'));
  const response = await post(app, '/api/saves/source/backups', { requestId: 'oversized' });
  assert.equal(response.status, 413);
  assert.equal((await json<{ code: string }>(response)).code, 'FILE_TOO_LARGE');
  assert.equal((await db.select().from(privateFiles)).length, 0);
});

test('concurrent creation and restore cannot consume the same last active-save slot', async t => {
  const { db, client, app } = await fresh();
  t.after(() => client.close());
  for (let i = 0; i < 8; i++) await seedSave(db, {id: `existing-${i}`, ownerId: A});
  const body = JSON.stringify(snapshot);
  await db.insert(privateFiles).values(file('valid', body));
  const [creation, restore] = await Promise.all([
    post(app, '/api/game-creations', { creationId: 'race-create', mode: 'CAREER' }),
    post(app, '/api/restores', { restoreRequestId: 'race-restore', backupId: 'valid', backupHash: hash(body) }),
  ]);
  assert.ok((creation.status === 200 && restore.status === 422) || (creation.status === 422 && restore.status === 201), `${creation.status} / ${restore.status}`);
  assert.equal((await db.select().from(gameSaves).where(eq(gameSaves.ownerId, A))).length, 10);
});

test('concurrent restores with one request id cannot report activation of different backups', async t => {
  const { db, client, app } = await fresh();
  t.after(() => client.close());
  const first = JSON.stringify(snapshot);
  const second = JSON.stringify({...snapshot, revision: '1'});
  await db.insert(privateFiles).values([file('first', first), file('second', second)]);
  const responses = await Promise.all([
    post(app, '/api/restores', { restoreRequestId: 'conflict', backupId: 'first', backupHash: hash(first) }),
    post(app, '/api/restores', { restoreRequestId: 'conflict', backupId: 'second', backupHash: hash(second) }),
  ]);
  assert.deepEqual(responses.map(response => response.status).sort(), [201, 400]);
  const rows = await db.select().from(gameSaves).where(eq(gameSaves.ownerId, A));
  assert.equal(rows.length, 2);
});

test('invalid cursor and JSON null are rejected, longest valid server save ID accepts commands', async t => {
  const { app, client } = await fresh();
  t.after(() => client.close());
  for (const value of ['2026-02-30T00:00:00.000000Z|source','2026-13-01T00:00:00.000000Z|source','2026-01-01T24:00:00.000000Z|source']) {
    const result = await app.request(`/api/saves?cursor=${encodeURIComponent(value)}`, {headers:headers()});
    assert.equal(result.status, 400);
  }
  assert.equal((await post(app, '/api/game-creations', null)).status, 400);
  assert.equal((await post(app, '/api/saves/source/commands', null)).status, 400);
  const created = await post(app, '/api/game-creations', {creationId: 'x'.repeat(128), mode: 'CAREER'});
  assert.equal(created.status, 200);
  const { saveId } = await json<{saveId: string}>(created);
  const command = await post(app, `/api/saves/${saveId}/commands`, {
    commandId: 'c-1', expectedRevision: 0, type: 'ALLOCATE_DEMO',
    payload: {total: 3, weights: [1, 1, 1], capacities: [10, 10, 10]},
  });
  assert.equal(command.status, 200);
  assert.equal((await app.request(`/api/saves/${saveId}/commands/c-1`, {headers: headers()})).status, 200);

  const backup = await post(app, `/api/saves/${saveId}/backups`, {requestId: 'long-save-backup'});
  assert.equal(backup.status, 201);
  const { fileId, contentHash } = await json<{fileId:string;contentHash:string}>(backup);
  const restored = await post(app, '/api/restores', {restoreRequestId: 'r'.repeat(128), backupId: fileId, backupHash: contentHash});
  assert.equal(restored.status, 201);
  const {targetSaveId} = await json<{targetSaveId:string}>(restored);
  assert.equal((await post(app, `/api/saves/${targetSaveId}/commands`, {
    commandId: 'c-2', expectedRevision: 1, type: 'ALLOCATE_DEMO',
    payload: {total: 3, weights: [1, 1, 1], capacities: [10, 10, 10]},
  })).status, 200);
});

test('command canonical hash preserves own prototype keys and rejects excessive nesting', async t => {
  const { app, client } = await fresh();
  t.after(() => client.close());
  const ordinary = { type: 'ALLOCATE_DEMO', expectedRevision: 0, payload: {total: 3, weights: [1], capacities: [10]} };
  const special = JSON.parse('{"total":3,"weights":[1],"capacities":[10],"__proto__":{"flag":true}}') as unknown;
  assert.notEqual(requestHash(ordinary), requestHash({...ordinary, payload: special}));
  assert.equal((await post(app, '/api/saves/source/commands', {...ordinary, commandId: 'canonical'})).status, 200);
  assert.equal((await post(app, '/api/saves/source/commands', {...ordinary, commandId: 'canonical', payload: special})).status, 409);
  let nested: unknown = 0;
  for (let i = 0; i < 100; i++) nested = [nested];
  const bad = await post(app, '/api/saves/source/commands', { ...ordinary, expectedRevision: 1, commandId: 'deep', payload: nested });
  assert.equal(bad.status, 400);
  assert.equal((await json<{code: string}>(bad)).code, 'INVALID_REQUEST');
});
