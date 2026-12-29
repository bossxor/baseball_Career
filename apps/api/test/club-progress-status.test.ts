import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb, seedAllowedSubject } from '@playball/db';
import type { KboClubGame, KboClubProgressStop } from '@playball/engine';
import { createApp } from '../src/app.js';
import { applyClubSave, clubScreenOf } from '../src/club-shell.js';
import { json } from './json.js';

type AdvanceProgress = { stopReason: KboClubProgressStop; daysClosed: number; plateAppearances: number; completedInnings: number; nextWorldDay: number | null; gameRevision: number };
type Receipt = { revision: string; summary: { advanceProgress?: AdvanceProgress } };
type View = { advanceProgress?: AdvanceProgress; commands: { type: string; label: string }[]; revision: string };
const auth = { Authorization: 'Bearer dev:club-progress-local', 'Content-Type': 'application/json' };
const clubCreate = { type: 'CLUB_CREATE', payload: { worldKey: 'club-progress', seed: 'club-progress-fixture', difficulty: 'REALISTIC', clubId: 'LG' } };

test('club progress receipt and current view distinguish a partial day, replay safely and eventually report day closed', async () => {
  const { db, client } = await createTestDb();
  try {
    await seedAllowedSubject(db, 'club-progress-local');
    const app = createApp({ db, auth: { allowDevBearer: true } });
    const created = await json<{ saveId: string }>(await app.request('/api/game-creations', { method: 'POST', headers: auth, body: JSON.stringify({ creationId: 'progress-save', mode: 'CLUB' }) }));
    const root = `/api/saves/${created.saveId}`;
    const send = async (body: object): Promise<Receipt> => {
      const response = await app.request(`${root}/commands`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
      assert.equal(response.status, 200); return json<Receipt>(response);
    };
    const view = async (): Promise<View> => json<View>(await app.request(`${root}/screens/S13`, { headers: auth }));
    await send({ commandId: 'create', expectedRevision: 0, ...clubCreate });
    const started = await send({ commandId: 'start', expectedRevision: 1, type: 'CLUB_START', payload: {} });
    assert.equal(started.revision, '2');
    const before = await view(); assert.equal(before.advanceProgress, undefined); assert.equal(before.commands.find(c => c.type === 'CLUB_ADVANCE')?.label, '1일 진행');
    const command = { commandId: 'advance-first', expectedRevision: 2, type: 'CLUB_ADVANCE', payload: { maxDays: 1 } };
    const first = await send(command);
    const partial = first.summary.advanceProgress!;
    assert.equal(partial.stopReason, 'CHUNK_LIMIT'); assert.equal(partial.daysClosed, 0); assert.equal(partial.nextWorldDay, 31);
    assert.ok(partial.completedInnings <= 20 && partial.plateAppearances <= 1000);
    const read = await view(); assert.deepEqual(read.advanceProgress, partial); assert.equal(read.commands.find(c => c.type === 'CLUB_ADVANCE')?.label, '당일 계속 진행');
    assert.deepEqual(await send(command), first, 'same receipt replay does not advance again');
    assert.equal((await view()).revision, first.revision);
    let latest = first;
    for (let i=0; latest.summary.advanceProgress?.daysClosed === 0 && i<19; i++) {
      latest = await send({ ...command, commandId: `advance-${i}`, expectedRevision: latest.revision });
    }
    const final = latest.summary.advanceProgress!;
    assert.equal(final.daysClosed, 1); assert.equal(final.nextWorldDay, 32);
    const current = await view(); assert.deepEqual(current.advanceProgress, final); assert.equal(current.commands.find(c => c.type === 'CLUB_ADVANCE')?.label, '1일 진행');
  } finally { await client.close(); }
});

test('club screen reports an engine safety stop without encouraging another futile click; older/stale receipts never claim progress', () => {
  const initial = applyClubSave({ schemaVersion: 1 }, { commandId: 'create', expectedRevision: 0, ...clubCreate });
  const started = applyClubSave(initial.nextState, { commandId: 'start', expectedRevision: 1, type: 'CLUB_START', payload: {} });
  const game = started.nextState.club as KboClubGame;
  const hard = { stopReason: 'ENGINE_LIMIT', daysClosed: 0, plateAppearances: 10, completedInnings: 1, nextWorldDay: game.progress!.nextWorldDay, gameRevision: game.revision };
  const hardView = clubScreenOf({ ...started.nextState, lastClubAdvance: hard }, 'S13', {});
  assert.deepEqual(hardView.advanceProgress, hard);
  assert.equal(hardView.commands.some(c => c.type === 'CLUB_ADVANCE'), false);
  assert.equal(clubScreenOf(started.nextState, 'S13', {}).advanceProgress, undefined);
  assert.equal(clubScreenOf({ ...started.nextState, lastClubAdvance: { ...hard, gameRevision: game.revision - 1 } }, 'S13', {}).advanceProgress, undefined);
  const legacyHard = { ...game, progress: { ...game.progress!, pendingGame: { leagueKey: 'KBO', job: { stopReason: 'ENGINE_LIMIT' } } as NonNullable<NonNullable<KboClubGame['progress']>['pendingGame']> } };
  const legacyView = clubScreenOf({ ...started.nextState, club: legacyHard }, 'S13', {});
  assert.equal(legacyView.advanceProgress, undefined, 'do not infer days closed for older saves');
  assert.equal(legacyView.advanceBlocked, 'ENGINE_LIMIT');
  assert.equal(legacyView.commands.some(c => c.type === 'CLUB_ADVANCE'), false);
});
