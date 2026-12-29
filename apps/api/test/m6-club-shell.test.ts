import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDb, gameSaves, seedAllowedSubject } from '@playball/db';
import { autoClubLineup, type ClubLineupDraft, type KboClubGame } from '@playball/engine';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { json } from './json.js';

const SUBJECT = 'm6-club';
const auth = { Authorization: `Bearer dev:${SUBJECT}`, 'Content-Type': 'application/json' };

test('club creation is stored once and S13/S15 read that save', async () => {
  const { db, client } = await createTestDb();
  await seedAllowedSubject(db, SUBJECT);
  const app = createApp({ db, auth: { allowDevBearer: true } });
  const created = await app.request('/api/game-creations', {
    method: 'POST', headers: auth, body: JSON.stringify({ creationId: 'club-1', mode: 'CLUB' }),
  });
  assert.equal(created.status, 200);
  const { saveId } = await json<{ saveId: string }>(created);
  const body = {
    commandId: 'club-1:club', expectedRevision: 0, type: 'CLUB_CREATE',
    payload: { worldKey: 'kbo-club', seed: 'club-1', difficulty: 'REALISTIC', clubId: 'LG' },
  };
  const first = await app.request(`/api/saves/${saveId}/commands`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
  assert.equal(first.status, 200, await first.clone().text());
  const receipt = await json<{ revision: string; phase: string; summary: { clubId: string } }>(first);
  assert.equal(receipt.revision, '1');
  assert.equal(receipt.phase, 'PRESEASON_SETUP');
  assert.equal(receipt.summary.clubId, 'LG');
  const replay = await app.request(`/api/saves/${saveId}/commands`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
  assert.deepEqual(await json(replay), receipt);

  const again = await app.request(`/api/saves/${saveId}/commands`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ ...body, commandId: 'club-2', expectedRevision: 1 }),
  });
  assert.equal(again.status, 400);
  assert.equal((await json<{ code: string }>(again)).code, 'CLUB_ALREADY_CREATED');

  const home = await app.request(`/api/saves/${saveId}/screens/S13`, { headers: auth });
  assert.equal(home.status, 200);
  const view = await json<{ lines: { label: string; value: string }[]; commands: { type: string }[]; revision: string }>(home);
  assert.equal(view.revision, '1', 'club view exposes the revision for direct links');
  assert.equal(view.lines.find(line => line.label === '구단')?.value, 'LG 트윈스');
  assert.equal(view.commands[0]?.type, 'CLUB_START');

  const readGame = async () => {
    const [row] = await db.select({ state: gameSaves.state }).from(gameSaves).where(eq(gameSaves.id, saveId));
    const game = (row?.state as { club?: KboClubGame } | undefined)?.club;
    assert.ok(game);
    return game;
  };
  const readLineup = async () => {
    const response = await app.request(`/api/saves/${saveId}/screens/S15`, { headers: auth });
    assert.equal(response.status, 200, await response.clone().text());
    return json<{ lines: { label: string; value: string }[]; commands: { label: string; type: string }[]; links: { screenId: string }[]; revision: string }>(response);
  };
  const expectedLineup = (game: KboClubGame, draft: ClubLineupDraft, starterLabel: string) => [
    { label: starterLabel, value: game.world.players[draft.startingPitcher]!.name },
    ...draft.battingOrder.map((key, i) => ({ label: `타순 ${i + 1}번`, value: game.world.players[key]!.name })),
  ];
  const autoGame = await readGame();
  assert.equal(autoGame.lineup, undefined);
  const preview = await readLineup();
  assert.equal(preview.revision, '1');
  assert.deepEqual(preview.lines.slice(0, 10), expectedLineup(autoGame, autoClubLineup(autoGame), '자동 선발'));
  assert.deepEqual(preview.lines.at(-1), { label: '불펜', value: '편성 없음' });
  assert.equal((await readGame()).lineup, undefined, 'reading the automatic preview must not save it');

  const lineup = await app.request(`/api/saves/${saveId}/commands`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ commandId: 'line-1', expectedRevision: 1, type: 'CLUB_LINEUP', payload: { auto: true } }),
  });
  assert.equal(lineup.status, 200, await lineup.clone().text());
  assert.equal((await json<{ revision: string }>(lineup)).revision, '2');
  const board = await readLineup();
  const lined = await readGame();
  assert.ok(lined.lineup);
  assert.deepEqual(board.lines.slice(0, 10), expectedLineup(lined, lined.lineup.draft, '저장된 선발'));
  assert.equal(board.revision, '2');

  const bullpen = await app.request(`/api/saves/${saveId}/commands`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ commandId: 'pen-1', expectedRevision: 2, type: 'CLUB_BULLPEN', payload: { auto: true } }),
  });
  assert.equal(bullpen.status, 200, await bullpen.clone().text());
  const withPen = await readGame(), penBoard = await readLineup();
  assert.ok(withPen.bullpen);
  assert.equal(penBoard.revision, '3');
  const roles = { CP: '마무리', SU: '셋업', MR: '중간계투', LR: '롱릴리프' } as const;
  const assignments = Object.entries(withPen.bullpen.slots).sort(([keyA, roleA], [keyB, roleB]) => Object.keys(roles).indexOf(roleA) - Object.keys(roles).indexOf(roleB) || (keyA < keyB ? -1 : keyA > keyB ? 1 : 0));
  assert.equal(assignments.length, 8);
  assert.deepEqual(penBoard.lines.slice(10), assignments.map(([key, role]) => ({ label: `불펜 · ${roles[role]}`, value: withPen.world.players[key]!.name })));
  assert.deepEqual(penBoard.lines.slice(0, 10), board.lines.slice(0, 10), 'bullpen must not change the saved batting order');
  assert.ok(penBoard.commands.some(command => command.type === 'CLUB_LINEUP' && command.label === '라인업 해제'));
  assert.ok(penBoard.commands.some(command => command.type === 'CLUB_BULLPEN' && command.label === '불펜 해제'));
  const clear = await app.request(`/api/saves/${saveId}/commands`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ commandId: 'pen-clear', expectedRevision: 3, type: 'CLUB_BULLPEN', payload: { clear: true } }),
  });
  assert.equal(clear.status, 200, await clear.clone().text());
  const cleared = await readLineup();
  assert.equal(cleared.revision, '4');
  assert.deepEqual(cleared.lines.at(-1), { label: '불펜', value: '편성 없음' });
  const otherScreen = await app.request(`/api/saves/${saveId}/screens/S13`, { headers: auth });
  const otherView = await json<{ lines: { label: string }[] }>(otherScreen);
  assert.ok(otherView.lines.every(line => !line.label.startsWith('타순 ') && !line.label.startsWith('불펜 ·')));
  // Synthetic legitimate-world injuries prevent a legal automatic preview, not S15 navigation.
  const clearedLineup = await app.request(`/api/saves/${saveId}/commands`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ commandId: 'line-clear', expectedRevision: 4, type: 'CLUB_LINEUP', payload: { clear: true } }),
  });
  assert.equal(clearedLineup.status, 200);
  const [healthyRow] = await db.select({ state: gameSaves.state, revision: gameSaves.revision }).from(gameSaves).where(eq(gameSaves.id, saveId));
  assert.ok(healthyRow);
  const healthyState = healthyRow.state as { club: KboClubGame };
  assert.equal(healthyState.club.lineup, undefined);
  const firstTeam = healthyState.club.world.clubs.find(c => c.id === 'LG')!.firstTeam;
  const hitters = firstTeam.filter(key => healthyState.club.world.players[key]!.kind === 'HITTER');
  assert.equal(hitters.length, 15);
  const pitchers = firstTeam.filter(key => healthyState.club.world.players[key]!.kind === 'PITCHER');
  for (const [injured, reason, expectedError] of [
    [hitters.slice(0, 7), '출전 가능한 1군 타자로 유효한 라인업을 구성할 수 없습니다. 선수단을 확인하세요.', 'ROSTER_INVALID: no legal field lineup'],
    [pitchers, '출전 가능한 1군 투수가 없습니다. 선수단을 확인하세요.', 'NO_HEALTHY_KBO_PITCHER'],
  ] as const) {
    const injuredState = structuredClone(healthyState);
    // An existing bullpen remains readable/clearable even when no healthy pitcher remains.
    const hasSavedBullpen = injured === pitchers;
    if (hasSavedBullpen) injuredState.club.bullpen = structuredClone(withPen.bullpen!);
    for (const key of injured) injuredState.club.health.injuries[key] = {
      severity: 'MILD', remainingTeamGames: 6,
      diagnosedGameKey: 'synthetic-injury', seasonKey: injuredState.club.world.seasonKey,
    };
    await db.update(gameSaves).set({ state: injuredState }).where(eq(gameSaves.id, saveId));
    const blocked = await readLineup();
    assert.equal(blocked.revision, '5');
    assert.deepEqual(blocked.lines, [{ label: '라인업 구성 불가', value: reason },
      ...(hasSavedBullpen ? penBoard.lines.slice(10) : [{ label: '불펜', value: '편성 없음' }])]);
    assert.ok(!blocked.commands.some(command => command.type === 'CLUB_LINEUP'));
    assert.ok(blocked.commands.some(command => command.type === 'CLUB_BULLPEN'));
    assert.equal(blocked.commands.some(command => command.label === '불펜 해제'), hasSavedBullpen);
    assert.ok(blocked.links.some(link => link.screenId === 'S14'));
    const invalid = await app.request(`/api/saves/${saveId}/commands`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({ commandId: 'blocked-auto', expectedRevision: 5, type: 'CLUB_LINEUP', payload: { auto: true } }),
    });
    assert.equal(invalid.status, 400);
    assert.equal((await json<{ code: string }>(invalid)).code, expectedError);
    const [after] = await db.select({ state: gameSaves.state, revision: gameSaves.revision }).from(gameSaves).where(eq(gameSaves.id, saveId));
    assert.equal(after?.revision, healthyRow.revision);
    // Compare persisted JSON, not object insertion order or null prototypes.
    assert.deepEqual(after?.state, JSON.parse(JSON.stringify(injuredState)));
  }
  await db.update(gameSaves).set({ state: healthyState }).where(eq(gameSaves.id, saveId));
  const recovered = await readLineup();
  assert.equal(recovered.revision, '5');
  assert.deepEqual(recovered.lines.slice(0, 10), expectedLineup(healthyState.club, autoClubLineup(healthyState.club), '자동 선발'));
  assert.ok(recovered.commands.some(command => command.type === 'CLUB_LINEUP' && command.label === '자동 편성'));
  await client.close();
});
