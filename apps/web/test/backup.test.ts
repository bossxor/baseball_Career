import assert from 'node:assert/strict';
import test from 'node:test';
import { createHttpApi } from '../src/http.js';
import { ApiError } from '../src/errors.js';
import { backupErrorMessage } from '../src/screens/Backup.js';
import { canActivateRestore, backupIntentKey, restoreIntentKey } from '../src/backup-model.js';
import type { BackupMeta, RestorePreview } from '../src/backup-model.js';

const hash = 'a'.repeat(64);
const META: BackupMeta = {
  fileId: 'local-backup', saveId: 'save A/1', kind: 'BACKUP', status: 'READY', fileName: 'local.json', contentHash: hash,
  byteSize: 120, createdAt: '2027-01-01T00:00:00Z', expiresAt: null,
};
const PREVIEW: RestorePreview = {
  backupId: META.fileId, contentHash: hash, sourceSaveId: META.saveId, sourceRevision: '7', schemaVersion: 1,
  supportedVersions: [1], targetSlotAvailable: true, blockingReasons: [],
};

test('S20 preview requires exact selected backup, hash, source, supported version and free slot', () => {
  assert.equal(canActivateRestore(META.saveId, META, PREVIEW, false), true);
  assert.equal(canActivateRestore('another-save', META, PREVIEW, true), false);
  for (const preview of [
    { ...PREVIEW, backupId: 'different' }, { ...PREVIEW, contentHash: 'b'.repeat(64) },
    { ...PREVIEW, sourceSaveId: 'other' }, { ...PREVIEW, schemaVersion: 2 },
    { ...PREVIEW, blockingReasons: ['BACKUP_INTEGRITY_ERROR'] },
  ]) assert.equal(canActivateRestore(META.saveId, META, preview, true), false);
  const noSlot = { ...PREVIEW, targetSlotAvailable: false, blockingReasons: ['SAVE_SLOT_REQUIRED'] };
  assert.equal(canActivateRestore(META.saveId, META, noSlot, false), false);
  assert.equal(canActivateRestore(META.saveId, META, noSlot, true), true, 'same uncertain activation can resolve a slot it already consumed');
  assert.notEqual(backupIntentKey(META.saveId), restoreIntentKey(META.saveId, META));
  assert.notEqual(restoreIntentKey(META.saveId, META), restoreIntentKey(META.saveId, { ...META, contentHash: 'b'.repeat(64) }));
});

test('S20 authenticated HTTP routes carry exact idempotency ids and restore artifact hash; restored label is distinguishable', async t => {
  const old = globalThis.fetch; t.after(() => { globalThis.fetch = old; });
  const calls: { path: string; method: string; body: unknown }[] = [];
  const info = { id: META.saveId, mode: 'CAREER', revision: '7', phase: 'season', summary: { name: 'Player', displayName: 'Player 복원본' }, updatedAt: META.createdAt };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname, method = init?.method ?? 'GET';
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic');
    assert.equal(init?.redirect, 'error');
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, method, body });
    if (path === '/api/saves') return Response.json({ items: [info] });
    if (path === '/api/saves/save%20A%2F1') return Response.json(info);
    if (path.endsWith('/backups')) return method === 'GET' ? Response.json({ items: [META] }) : Response.json({ ...META, requestId: 'backup-intent' }, { status: 201 });
    if (path === '/api/restores/preview') return Response.json(PREVIEW);
    if (path === '/api/restores') return Response.json({ restoreRequestId: 'restore-intent', status: 'ACTIVATED', targetSaveId: 'new-save', sourceBackupId: META.fileId }, { status: 201 });
    throw new Error('Unexpected request');
  }) as typeof fetch;
  const api = createHttpApi({ baseUrl: 'https://api.test', getToken: () => 'synthetic' });
  const files = api.privateFiles!;
  assert.equal((await api.home()).saves[0]?.title, 'Player 복원본');
  assert.equal((await files.save(META.saveId)).title, 'Player 복원본');
  assert.deepEqual(await files.backups(META.saveId), [META]);
  await files.createBackup(META.saveId, 'backup-intent');
  await files.createBackup(META.saveId, 'backup-intent');
  const preview = await files.previewRestore(META.fileId);
  assert.equal((await files.activateRestore(preview, 'restore-intent', 'Player 복원본')).targetSaveId, 'new-save');
  await files.activateRestore(preview, 'restore-intent', 'Player 복원본');
  assert.deepEqual(calls.filter(call => call.method === 'POST').map(call => [call.path, call.body]), [
    ['/api/saves/save%20A%2F1/backups', { requestId: 'backup-intent' }],
    ['/api/saves/save%20A%2F1/backups', { requestId: 'backup-intent' }],
    ['/api/restores/preview', { backupId: META.fileId }],
    ['/api/restores', { restoreRequestId: 'restore-intent', backupId: META.fileId, backupHash: hash, displayName: 'Player 복원본' }],
    ['/api/restores', { restoreRequestId: 'restore-intent', backupId: META.fileId, backupHash: hash, displayName: 'Player 복원본' }],
  ]);
});

test('S20 error statuses remain explicit; malformed/foreign backup data and source-overwrite receipts are rejected', async t => {
  const old = globalThis.fetch; t.after(() => { globalThis.fetch = old; });
  let response: () => Response = () => Response.json({ code: 'FORBIDDEN' }, { status: 403 });
  globalThis.fetch = (async () => response()) as typeof fetch;
  const files = createHttpApi({ baseUrl: 'https://api.test', getToken: () => 'synthetic' }).privateFiles!;
  const codeOf = (code: string) => (err: unknown) => err instanceof ApiError && err.code === code;
  await assert.rejects(files.backups(META.saveId), codeOf('FORBIDDEN'));
  response = () => Response.json({ code: 'BACKUP_RATE_LIMITED' }, { status: 429 });
  await assert.rejects(files.createBackup(META.saveId, 'intent'), codeOf('BACKUP_RATE_LIMITED'));
  response = () => Response.json({ code: 'SAVE_SLOT_REQUIRED' }, { status: 422 });
  await assert.rejects(files.activateRestore(PREVIEW, 'intent', 'copy'), codeOf('SAVE_SLOT_REQUIRED'));
  response = () => Response.json({ items: [{ ...META, saveId: 'other' }] });
  await assert.rejects(files.backups(META.saveId), codeOf('INVALID_BACKUP_RESPONSE'));
  response = () => Response.json({ ...META, requestId: 'different' });
  await assert.rejects(files.createBackup(META.saveId, 'intent'), codeOf('INVALID_BACKUP_RESPONSE'));
  response = () => Response.json({ restoreRequestId: 'intent', status: 'ACTIVATED', targetSaveId: META.saveId, sourceBackupId: META.fileId });
  await assert.rejects(files.activateRestore(PREVIEW, 'intent', 'copy'), codeOf('INVALID_RESTORE_RESPONSE'));
  assert.match(backupErrorMessage(new ApiError('FORBIDDEN'), 'load'), /접근할 수 없습니다/);
  assert.match(backupErrorMessage(new ApiError('BACKUP_RATE_LIMITED'), 'backup'), /요청 제한/);
  assert.match(backupErrorMessage(new ApiError('SAVE_SLOT_REQUIRED'), 'restore'), /저장 슬롯이 부족/);
  assert.match(backupErrorMessage(new ApiError('BACKUP_INTEGRITY_ERROR'), 'preview'), /검증하지 못했습니다/);
  assert.match(backupErrorMessage(new Error('test'), 'load'), /없는 상태로 판단하지 않습니다/);
});

test('legacy oversized READY metadata remains listable alongside small usable backups, independent of policy', async t => {
  const { MAX_INLINE_BACKUP_BYTES, requiresManagedRestore } = await import('../src/backup-model.js');
  const old = globalThis.fetch; t.after(() => { globalThis.fetch = old; });
  const oversized: BackupMeta = { ...META, fileId: 'large-old', fileName: 'old-large.json', byteSize: MAX_INLINE_BACKUP_BYTES + 1, restorePolicy: 'SERVER_RESTORE_REQUIRED' };
  const oldServer: BackupMeta = { ...META, fileId: 'old-server-large', byteSize: MAX_INLINE_BACKUP_BYTES + 400 };
  const misclassified: BackupMeta = { ...oversized, fileId: 'wrong-inline-policy', restorePolicy: 'INLINE_V1' };
  const explicitlyManaged: BackupMeta = { ...META, fileId: 'managed-small', restorePolicy: 'SERVER_RESTORE_REQUIRED' };
  const small: BackupMeta = { ...META, fileId: 'small', byteSize: MAX_INLINE_BACKUP_BYTES, restorePolicy: 'INLINE_V1' };
  const items = [oversized, oldServer, misclassified, explicitlyManaged, small, META];
  let response = () => Response.json({ items });
  globalThis.fetch = (async () => response()) as typeof fetch;
  const files = createHttpApi({ baseUrl: 'https://api.test', getToken: () => 'synthetic' }).privateFiles!;
  const listed = await files.backups(META.saveId);
  assert.deepEqual(listed, items, 'legacy large item must not invalidate the list');
  assert.deepEqual(listed.map(requiresManagedRestore), [true, true, true, true, false, false]);
  for (const large of listed.slice(0,4)) {
    const preview = { ...PREVIEW, backupId: large.fileId, contentHash: large.contentHash };
    assert.equal(canActivateRestore(META.saveId, large, preview, false), false);
    assert.equal(canActivateRestore(META.saveId, large, preview, true), false, 'uncertain id never bypasses size/management guard');
  }
  assert.equal(canActivateRestore(META.saveId, small, { ...PREVIEW, backupId: small.fileId }, false), true);
  assert.equal(canActivateRestore(META.saveId, META, PREVIEW, false), true);
  response = () => Response.json({ items: [small, { ...oversized, saveId: 'foreign-save' }] });
  await assert.rejects(files.backups(META.saveId), (err: unknown) => err instanceof ApiError && err.code === 'INVALID_BACKUP_RESPONSE');
  response = () => Response.json({ ...oversized, requestId: 'legacy-replay' }, { status: 200 });
  assert.equal(requiresManagedRestore(await files.createBackup(META.saveId, 'legacy-replay')), true);
});

test('oversized rejection and managed restore requirement are distinct, preserve source and communicate recovery next step', async t => {
  const old = globalThis.fetch; t.after(() => { globalThis.fetch = old; });
  let response = () => Response.json({ code: 'FILE_TOO_LARGE' }, { status: 413 });
  globalThis.fetch = (async () => response()) as typeof fetch;
  const files = createHttpApi({ baseUrl: 'https://api.test', getToken: () => 'synthetic' }).privateFiles!;
  const code = (expected: string) => (err: unknown) => err instanceof ApiError && err.code === expected;
  await assert.rejects(files.createBackup(META.saveId, 'large-attempt'), code('FILE_TOO_LARGE'));
  response = () => Response.json({ code: 'BACKUP_REQUIRES_SERVER_RESTORE' }, { status: 422 });
  await assert.rejects(files.previewRestore(META.fileId), code('BACKUP_REQUIRES_SERVER_RESTORE'));
  await assert.rejects(files.activateRestore(PREVIEW, 'legacy-attempt', 'copy'), code('BACKUP_REQUIRES_SERVER_RESTORE'));
  response = () => Response.json({ code: 'FORBIDDEN' }, { status: 403 });
  await assert.rejects(files.backups(META.saveId), code('FORBIDDEN'));
  const tooLarge = backupErrorMessage(new ApiError('FILE_TOO_LARGE'), 'backup');
  assert.match(tooLarge, /새 게임 백업을 만들지 못했습니다/);
  assert.match(tooLarge, /원본 게임과 기존 백업은 유지/);
  assert.match(tooLarge, /운영자에게 문의/);
  const legacy = backupErrorMessage(new ApiError('BACKUP_REQUIRES_SERVER_RESTORE'), 'restore');
  assert.match(legacy, /기존 백업은 보존/);
  assert.match(legacy, /관리형 복원/);
  assert.doesNotMatch(legacy, /검증하지 못했습니다|손상/);
});

test('S20 session registry coalesces an in-flight intent, retains settled identity until visible acknowledgement, and bounds unresolved history', async () => {
  const { createBackupIntents, MAX_BACKUP_INTENTS } = await import('../src/backup-model.js');
  let sequence = 0;
  const registry = createBackupIntents(() => `id-${++sequence}`);
  const key = backupIntentKey(META.saveId), first = registry.of(key);
  let release!: (reply: string) => void;
  let executions = 0;
  const old = registry.execute(key, first, () => { executions++; return new Promise<string>(resolve => { release = resolve; }); });
  const remounted = registry.execute(key, registry.of(key), async () => { executions++; return 'duplicate'; });
  await Promise.resolve();
  assert.equal(executions, 1);
  registry.done(key, first); // Cannot retire a still-pending operation.
  assert.equal(registry.peek(key), first);
  release('receipt');
  assert.equal(await old, 'receipt');
  assert.equal(await remounted, 'receipt');
  // A retired screen does not acknowledge a settlement. A later screen retries it.
  assert.equal(registry.of(key), first);
  assert.equal(await registry.execute(key, first, async () => { executions++; return 'same receipt'; }), 'same receipt');
  registry.done(key, first);
  assert.notEqual(registry.of(key), first);
  registry.done(key, first); // An obsolete caller cannot clear a newer intent.
  assert.ok(registry.peek(key));
  const nextSession = createBackupIntents(() => 'new-session-id');
  assert.equal(nextSession.peek(key), undefined);
  assert.equal(nextSession.of(key), 'new-session-id');
  for (let i = 1; i < MAX_BACKUP_INTENTS; i++) registry.of(`history-${i}`);
  assert.throws(() => registry.of('overflow'), (err: unknown) => err instanceof ApiError && err.code === 'BACKUP_INTENT_LIMIT');
  assert.ok(registry.peek(key), 'must never evict an unresolved ID');
  registry.done('history-1', registry.peek('history-1')!);
  assert.doesNotThrow(() => registry.of('new-after-acknowledgement'));
});
