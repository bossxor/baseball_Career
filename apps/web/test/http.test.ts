import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpApi } from '../src/http.js';

test('http api maps saves list and create→seed→career against a stub fetch', async () => {
  const calls: { url: string; method: string; body?: string }[] = [];
  const revisions: Record<string, string> = {};
  const state = { seeded: false, day: 0 };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url, method, ...(body ? { body } : {}) });

    if (url.endsWith('/api/saves') && method === 'GET') {
      return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
    }
    if (url.endsWith('/api/game-creations')) {
      revisions['save_c1'] = '0';
      return new Response(JSON.stringify({ saveId: 'save_c1', revision: '0', phase: 'BOOT', mode: 'CAREER' }), { status: 200 });
    }
    if (url.includes('/commands') && method === 'POST') {
      const parsed = JSON.parse(body!) as { type: string; commandId: string; expectedRevision: number };
      const next = String(Number(revisions['save_c1'] ?? '0') + 1);
      revisions['save_c1'] = next;
      if (parsed.type === 'UI_SEED') state.seeded = true;
      if (parsed.type === 'UI_ADVANCE') state.day += 7;
      return new Response(JSON.stringify({ commandId: parsed.commandId, revision: next, phase: 'season', summary: {}, eventIds: [], nextActions: [] }), { status: 200 });
    }
    if (url.endsWith('/career')) {
      return new Response(JSON.stringify({
        saveId: 'save_c1',
        revision: revisions['save_c1'] ?? '0',
        protagonist: { name: '김HTTP', kindLabel: '타자', positionLabel: '중견수', ageLabel: '18세' },
        stage: { leagueLabel: '고교', teamName: '가상고', seasonLabel: '고교 3학년', phaseLabel: '1주차' },
        progress: { mode: 'NEXT_MAJOR_EVENT', alternatives: ['ONE_GAME', 'ONE_WEEK'] },
        pendingEventTitle: null,
        recentRecords: state.day ? [{ label: '진행한 날', value: `${state.day}일` }] : [],
        nextActions: [{ id: 'advance', label: '진행', kind: 'ADVANCE', primary: true }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: 'NOT_FOUND' }), { status: 404 });
  }) as typeof fetch;

  const api = createHttpApi({ baseUrl: 'https://api.test', getToken: () => 'dev:t' });
  assert.equal((await api.home()).saves.length, 0);
  const { saveId } = await api.create({
    commandId: 'c1', name: '김HTTP', kind: 'HITTER', position: 'CF', throws: 'R', bats: 'L',
    pitchForm: null, archetype: 'BALANCED', focus: ['CONTACT', 'POWER', 'DISCIPLINE', 'RUNNING'],
  });
  assert.equal(saveId, 'save_c1');
  assert.equal(state.seeded, true);
  const before = await api.career(saveId);
  const after = await api.act(saveId, 'advance', 'ONE_WEEK', 'a1');
  assert.notDeepEqual(after.recentRecords, before.recentRecords);
  assert.ok(calls.some(c => c.url.includes('/game-creations')));
  assert.ok(calls.some(c => c.body?.includes('UI_SEED')));
});

test('http api: a 401 calls onUnauthorized once and surfaces AUTH_REQUIRED', async () => {
  let calls = 0;
  globalThis.fetch = (async () => new Response(JSON.stringify({ code: 'AUTH_REQUIRED' }), { status: 401 })) as typeof fetch;
  const api = createHttpApi({ baseUrl: 'https://api.test', getToken: () => 'expired', onUnauthorized: () => { calls++; } });
  await assert.rejects(api.home(), (err: unknown) => (err as { code?: string }).code === 'AUTH_REQUIRED');
  assert.equal(calls, 1);
});

test('http api: a retried command keeps the revision it was first sent with (lost response), and a conflict clears it', async () => {
  const sent: { commandId: string; expectedRevision: number }[] = [];
  let mode: 'LOSE' | 'OK' | 'CONFLICT' = 'LOSE';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/game-creations')) return new Response(JSON.stringify({ saveId: 's1', revision: mode === 'LOSE' ? '0' : '1', phase: 'BOOT', mode: 'CAREER' }), { status: 200 });
    if (url.includes('/commands')) {
      sent.push(JSON.parse(String(init?.body)) as { commandId: string; expectedRevision: number });
      if (mode === 'LOSE') throw new TypeError('network lost');
      if (mode === 'CONFLICT') return new Response(JSON.stringify({ code: 'REVISION_CONFLICT', currentRevision: '4' }), { status: 409 });
      return new Response(JSON.stringify({ commandId: 'x', revision: '2', phase: 'season', summary: {}, eventIds: [], nextActions: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: 'NOT_FOUND' }), { status: 404 });
  }) as typeof fetch;
  const request = { commandId: 'c9', name: '김HTTP', kind: 'HITTER' as const, position: 'CF', throws: 'R' as const, bats: 'L' as const, pitchForm: null, archetype: 'BALANCED', focus: ['CONTACT', 'POWER', 'DISCIPLINE', 'RUNNING'] };
  const api = createHttpApi({ baseUrl: 'https://api.test', getToken: () => 't' });
  await assert.rejects(api.create(request));
  mode = 'OK';
  await api.create(request);
  assert.deepEqual(sent.map(s => [s.commandId, s.expectedRevision]), [['c9:seed', 0], ['c9:seed', 0]], 'the retry resends revision 0, not the 1 the server now reports');
  mode = 'CONFLICT';
  await assert.rejects(api.choose('s1', 'S06', 'opt-a', 'k1'));
  mode = 'OK';
  await api.choose('s1', 'S06', 'opt-a', 'k1');
  assert.equal(sent.at(-1)!.expectedRevision, 4, 'after a conflict the same command id may use the fresh revision');
});

test('http api reuses the original command revision when its subsequent readback fails', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const sent: { commandId: string; expectedRevision: number }[] = [];
  const receipts = new Map<string, { expectedRevision: number; revision: string }>();
  let revision = 5, failReadback = false, postCount = 0;
  const screenReads: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/commands')) {
      const body = JSON.parse(String(init?.body)) as { commandId: string; expectedRevision: number };
      sent.push(body);
      const old = receipts.get(body.commandId);
      if (old) {
        if (old.expectedRevision !== body.expectedRevision) return Response.json({ code: 'COMMAND_ID_REUSED' }, { status: 409 });
        return Response.json({ revision: old.revision });
      }
      if (body.expectedRevision !== revision) return Response.json({ code: 'REVISION_CONFLICT', currentRevision: String(revision) }, { status: 409 });
      postCount++;
      revision++;
      receipts.set(body.commandId, { expectedRevision: body.expectedRevision, revision: String(revision) });
      return Response.json({ revision: String(revision) });
    }
    if (url.endsWith('/career') || url.includes('/screens/')) {
      screenReads.push(url);
      if (failReadback) { failReadback = false; throw new TypeError('fixture readback lost'); }
      return Response.json({ saveId: 's1', screenId: 'S15', revision: String(revision), lines: [], links: [], commands: [] });
    }
    return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
  }) as typeof fetch;
  const api = createHttpApi({ baseUrl: 'https://api.test', getToken: () => 'fixture' });
  await api.career('s1');
  failReadback = true;
  await assert.rejects(api.act('s1', 'advance', 'ONE_WEEK', 'a1'));
  await api.act('s1', 'advance', 'ONE_WEEK', 'a1');
  assert.equal(postCount, 1);
  assert.deepEqual(sent.slice(0, 2).map(x => [x.commandId, x.expectedRevision]), [['a1', 5], ['a1', 5]]);
  failReadback = true;
  await assert.rejects(api.clubCommand('s1', 'b1', 'CLUB_LINEUP', { auto: true }, 'S15'));
  const out = await api.clubCommand('s1', 'b1', 'CLUB_LINEUP', { auto: true }, 'S15');
  assert.equal(out.screenId, 'S15');
  assert.ok(screenReads.slice(-2).every(x => x.endsWith('/screens/S15')));
  assert.equal(postCount, 2);
  assert.deepEqual(sent.slice(2).map(x => [x.commandId, x.expectedRevision]), [['b1', 6], ['b1', 6]]);
  await api.clubCommand('s1', 'b2', 'CLUB_LINEUP', { auto: true }, 'S15');
  assert.equal(sent.at(-1)?.expectedRevision, 7);
});

test('http api starts from the revision of a directly linked decision or club screen', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const sent: number[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/screens/')) return Response.json({ revision: url.endsWith('/S15') ? '11' : '7' });
    if (url.endsWith('/commands')) {
      sent.push((JSON.parse(String(init?.body)) as { expectedRevision: number }).expectedRevision);
      return Response.json({ revision: String(sent.at(-1)! + 1) });
    }
    return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
  }) as typeof fetch;
  const api = createHttpApi({ baseUrl: 'https://api.test', getToken: () => 'fixture' });
  await api.decision('career-save', 'S21');
  await api.choose('career-save', 'S21', 'back', 'a');
  await api.club('club-save', 'S15');
  await api.clubCommand('club-save', 'b', 'CLUB_LINEUP', { auto: true }, 'S15');
  assert.deepEqual(sent, [7, 11]);
});

test('concurrent 401s invalidate an adapter once (an old session cannot clear a new one twice)', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let unauthorized = 0;
  globalThis.fetch = (async () => Response.json({ code: 'AUTH_REQUIRED' }, { status: 401 })) as typeof fetch;
  const api = createHttpApi({ baseUrl: 'https://api.test', getToken: () => 'expired', onUnauthorized: () => { unauthorized++; } });
  const result = await Promise.allSettled([api.home(), api.home()]);
  assert.ok(result.every(x => x.status === 'rejected'));
  assert.equal(unauthorized, 1);
});
