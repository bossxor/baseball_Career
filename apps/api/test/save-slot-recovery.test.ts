import assert from 'node:assert/strict';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { createTestDb, gameSaves, privateFiles, seedAllowedSubject, seedSave } from '@playball/db';
import { createApp } from '../src/app.js';
import { json } from './json.js';

async function fixture() {
  const { db, client } = await createTestDb();
  const owner = 'save-player';
  await seedAllowedSubject(db, owner);
  await seedAllowedSubject(db, 'other-player');
  await seedSave(db, { id: 'original', ownerId: owner });
  const app = createApp({ db, auth: { allowDevBearer: true } });
  const headers = (who = owner) => ({ Authorization: 'Bearer dev:' + who, 'Content-Type': 'application/json' });
  const post = (path: string, payload: unknown) => app.request(path, { method: 'POST', headers: headers(), body: JSON.stringify(payload) });
  const get = (path: string, who = owner) => app.request(path, { headers: headers(who) });
  const backup = async (n: number) => {
    const response = await post('/api/saves/original/backups', { requestId: 'snap-' + n });
    assert.equal(response.status, 201);
    return json<{ fileId: string; contentHash: string }>(response);
  };
  const restore = (snap: Awaited<ReturnType<typeof backup>>, job: string) => post('/api/restores', {
    backupId: snap.fileId, backupHash: snap.contentHash, restoreRequestId: job,
  });
  return { db, client, owner, post, get, restore, backup };
}

test('creation and restore share the last slot, even on overlapping requests from two tabs', async t => {
  const f = await fixture(); t.after(() => f.client.close());
  for (let i = 0; i < 8; i++) await seedSave(f.db, { id: 'existing-' + i, ownerId: f.owner });
  const snap = await f.backup(1);
  const results = await Promise.all([
    f.post('/api/game-creations', { creationId: 'new-at-cap', mode: 'CAREER' }),
    f.restore(snap, 'resume-at-cap'),
    f.post('/api/game-creations', { creationId: 'another-at-cap', mode: 'CLUB' }),
  ]);
  assert.equal(results.filter(r => r.ok).length, 1);
  for (const blocked of results.filter(r => !r.ok)) {
    assert.equal(blocked.status, 422);
    assert.equal((await json<{ code: string }>(blocked)).code, 'SAVE_SLOT_REQUIRED');
  }
  assert.equal((await f.db.select().from(gameSaves)).length, 10);
});

test('a lost restore response can be recovered by its own job id without restoring twice', async t => {
  const f = await fixture(); t.after(() => f.client.close());
  const snap = await f.backup(1);
  const [a, b] = await Promise.all([f.restore(snap, 'same-job'), f.restore(snap, 'same-job')]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  const target = (await json<{ targetSaveId: string }>(a)).targetSaveId;
  assert.equal((await json<{ targetSaveId: string }>(b)).targetSaveId, target);
  const poll = await f.get('/api/restores/same-job');
  assert.equal(poll.status, 200);
  const receipt = await json<{ status: string; targetSaveId: string; sourceBackupId: string }>(poll);
  assert.deepEqual([receipt.status, receipt.targetSaveId, receipt.sourceBackupId], ['ACTIVATED', target, snap.fileId]);
  assert.equal((await f.get('/api/restores/same-job', 'other-player')).status, 404);
  assert.equal((await f.get('/api/restores/unknown-job')).status, 404);
  assert.equal((await f.db.select().from(gameSaves)).length, 2);
});

test('preview and activation equally reject an incomplete v1 snapshot instead of inventing a BOOT save', async t => {
  const f = await fixture(); t.after(() => f.client.close());
  const snap = await f.backup(1);
  const body = JSON.stringify({ schemaVersion: 1, kind: 'BACKUP', saveId: 'original', revision: '0', mode: 'CAREER', phase: 'BOOT', summary: {} });
  const hash = createHash('sha256').update(body).digest('hex');
  await f.db.update(privateFiles).set({ body, contentHash: hash, byteSize: Buffer.byteLength(body) }).where(eq(privateFiles.id, snap.fileId));
  for (const res of [await f.post('/api/restores/preview', { backupId: snap.fileId }), await f.restore({ ...snap, contentHash: hash }, 'job-1')]) {
    assert.equal(res.status, 400);
    assert.equal((await json<{ code: string }>(res)).code, 'BACKUP_INTEGRITY_ERROR');
  }
  assert.equal((await f.db.select().from(gameSaves)).length, 1);
});
