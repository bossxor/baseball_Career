// Optional local-only integration regression. First build workspace deps (`npm run build`).
// Run: node --import tsx scripts/local-pglite-browser-s20-e2e.mjs
// Optional env: PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs, CHROMIUM_BIN=/path/to/chromium.
// Never uses DATABASE_URL, managed authentication, remote APIs, or existing saves.
// The API and Vite bind ephemeral loopback ports; all browser traffic outside the test origin is blocked.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

process.env.NODE_ENV = 'development';
for (const key of ['AUTH_MODE', 'NEON_AUTH_BASE_URL', 'DATABASE_URL', 'DATABASE_URL_DIRECT']) delete process.env[key];
for (const key of Object.keys(process.env)) if (key.startsWith('VITE_')) delete process.env[key];
process.env.VITE_API_BASE = '/';
process.env.VITE_DEV_TOKEN = 'dev:e2e-synthetic-a';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { createTestDb, seedAllowedSubject, gameSaves } = await import('@playball/db');
const { eq } = await import('drizzle-orm');
const { createApp } = await import('../apps/api/src/app.ts');
const { serve } = await import('@hono/node-server');
const { createServer } = await import('vite');
const root = fileURLToPath(new URL('../', import.meta.url));
const { db, client } = await createTestDb();
let api, vite, browser;
const routeCounts = new Map();
const browserErrors = [];
const record = response => {
  const url = new URL(response.url());
  if (!url.pathname.startsWith('/api/')) return;
  const pattern = url.pathname.replace(/\/saves\/[^/]+/g, '/saves/:saveId').replace(/\/files\/[^/]+/g, '/files/:fileId');
  const key = `${response.request().method()} ${pattern} ${response.status()}`;
  routeCounts.set(key, (routeCounts.get(key) ?? 0) + 1);
};
const TEST_NAME = '합성선수';
const ready = (page, screen) => page.locator(`main[data-screen="${screen}"][data-state="ready"]`).waitFor();
const button = (page, name) => page.getByRole('button', { name, exact: true });
const press = async (page, locator) => { await locator.focus(); await page.keyboard.press('Space'); };
const routeId = page => decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
async function call(page, path, payload) {
  const result = await page.evaluate(async ({ path, payload }) => {
    const token = sessionStorage.getItem('playball.jwt');
    if (!token?.startsWith('dev:e2e-synthetic-')) throw new Error('Missing synthetic test identity');
    const response = await fetch(path, { method: payload === undefined ? 'GET' : 'POST', headers: {
      Authorization: `Bearer ${token}`, ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
    }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
    return { status: response.status, text: await response.text(), hash: response.headers.get('X-Content-SHA256') };
  }, { path, payload });
  return { ...result, json: JSON.parse(result.text) };
}
async function commandClick(page, label, expectedType) {
  let receipt;
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/commands') && response.request().method() === 'POST' && response.request().postDataJSON().type === expectedType).then(async response => {
      assert.equal(response.status(), 200, `${expectedType} response status`); receipt = await response.json();
    }),
    button(page, label).click(),
  ]);
  assert.equal(receipt.summary.type, expectedType);
  return receipt;
}
async function snapshot(page, saveId, requestId, displayName) {
  const result = await call(page, `/api/saves/${encodeURIComponent(saveId)}/backups`, { requestId, displayName });
  assert.equal(result.status, 201, 'backup creation');
  const file = await call(page, `/api/files/${result.json.fileId}/content`);
  assert.equal(file.status, 200);
  assert.equal(file.hash, result.json.contentHash);
  assert.equal(createHash('sha256').update(file.text, 'utf8').digest('hex'), result.json.contentHash);
  assert.equal(file.json.saveId, saveId);
  assert.equal(file.json.kind, 'BACKUP');
  return { meta: result.json, body: file.json };
}
// Drop an actual committed response once, then require the UI to send the same id on retry.
async function loseResponseOnce(page, pattern, idField, click, retryLabel, successText, expectedFirstStatus) {
  const ids = []; let firstReceipt;
  const handler = async route => {
    if (route.request().method() !== 'POST') return route.continue();
    ids.push(route.request().postDataJSON()[idField]);
    if (ids.length !== 1) return route.continue();
    const actual = await route.fetch();
    assert.equal(actual.status(), expectedFirstStatus, 'server must commit before simulating lost acknowledgement');
    firstReceipt = await actual.json();
    await route.abort('failed');
  };
  await page.route(pattern, handler);
  try {
    await click();
    await page.getByText('작업 결과를 확인하지 못했습니다. 같은 버튼으로 다시 확인하세요.', { exact: true }).waitFor();
    await button(page, retryLabel).click();
    await page.getByText(successText, { exact: false }).waitFor();
    assert.equal(ids.length, 2);
    assert.equal(ids[0], ids[1], 'retry must use the same request id');
    return firstReceipt;
  } finally { await page.unroute(pattern, handler); }
}

try {
  await seedAllowedSubject(db, 'e2e-synthetic-a', 'Synthetic A');
  await seedAllowedSubject(db, 'e2e-synthetic-b', 'Synthetic B');
  const app = createApp({ db, auth: { allowDevBearer: true, neonAuthBaseUrl: '' } });
  api = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  if (!api.listening) await new Promise((resolve, reject) => api.once('listening', resolve).once('error', reject));
  const apiUrl = `http://127.0.0.1:${api.address().port}`;
  vite = await createServer({ root: resolve(root, 'apps/web'), configFile: false, envFile: false,
    mode: 'development', cacheDir: resolve(root, '.local-e2e-vite'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, proxy: { '/api': { target: apiUrl } } },
  });
  await vite.listen();
  const url = `http://127.0.0.1:${vite.httpServer.address().port}/`;
  browser = await chromium.launch(process.env.CHROMIUM_BIN ? { executablePath: process.env.CHROMIUM_BIN, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {});
  async function openContext(subject = 'a', initial = true) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await context.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    if (!initial) await context.addInitScript(token => sessionStorage.setItem('playball.jwt', token), `dev:e2e-synthetic-${subject}`);
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    page.on('pageerror', error => browserErrors.push(error.name));
    page.on('response', record);
    await page.goto(url);
    if (initial) { await page.locator('main[data-screen="LOGIN"]').waitFor(); await button(page, '개발 토큰으로 계속').click(); }
    await ready(page, 'S01');
    return { context, page };
  }
  const a = await openContext();
  const page = a.page;
  console.log('PASS real Vite development login → Hono /api/saves with disposable PGlite');
  await button(page, '새 커리어').click(); await ready(page, 'S02');
  await page.getByLabel('이름', { exact: true }).fill(TEST_NAME); await button(page, '다음').click();
  await press(page, page.getByRole('radio', { name: '타자', exact: true })); await button(page, '다음').click();
  await press(page, page.getByRole('group', { name: '포지션', exact: true }).getByRole('radio').first()); await button(page, '다음').click();
  await press(page, page.getByRole('group', { name: '던지는 손' }).getByRole('radio').first());
  await press(page, page.getByRole('group', { name: '치는 쪽' }).getByRole('radio').first()); await button(page, '다음').click();
  await press(page, page.getByRole('group', { name: '유형', exact: true }).getByRole('radio').first()); await button(page, '다음').click();
  const training = page.getByRole('group', { name: /집중 육성/ });
  for (let i=0;i<4;i++) await press(page, training.getByRole('checkbox').nth(i));
  await button(page, '다음').click(); await page.getByRole('region', { name: '생성 확인' }).waitFor();
  await button(page, '이 선수로 시작').click(); await ready(page, 'S03');
  await page.getByRole('heading', { name: TEST_NAME }).waitFor();
  const careerId = routeId(page);
  const careerPath = `/api/saves/${encodeURIComponent(careerId)}`;
  const initial = await call(page, `${careerPath}/career`);
  assert.equal(initial.status, 200); assert.equal(initial.json.protagonist.name, TEST_NAME); assert.equal(initial.json.revision, '1');
  for (let day=1;day<=3;day++) {
    await page.getByRole('radio', { name: '1경기', exact: true }).check();
    const receipt = await commandClick(page, '진행', 'UI_ADVANCE');
    assert.equal(receipt.summary.day, day);
    await ready(page, 'S03');
    await page.getByRole('region', { name: '최근 기록' }).getByText(`${day}일`, { exact: true }).waitFor();
  }
  await button(page, '사건 확인').click(); await ready(page, 'S06');
  await page.getByRole('radio', { name: '집중 훈련', exact: true }).check();
  await commandClick(page, '확정', 'UI_CHOOSE'); await ready(page, 'S03');
  await page.getByRole('region', { name: '최근 기록' }).getByText('4일', { exact: true }).waitFor();
  console.log('PASS browser career creation + 3 one-game advances + event choice → day 4');
  await button(page, '저장').click(); await ready(page, 'S20');
  await page.getByText('준비된 게임 백업이 없습니다.', { exact: true }).waitFor();
  const backupMeta = await loseResponseOnce(page, '**/api/saves/**/backups', 'requestId',
    () => button(page, '게임 백업 만들기').click(), '백업 결과 다시 확인', '게임 백업이 준비되었습니다:', 201);
  await ready(page, 'S20');
  const listing = await call(page, `${careerPath}/backups`);
  assert.equal(listing.status, 200); assert.equal(listing.json.items.length, 1); assert.equal(listing.json.items[0].fileId, backupMeta.fileId);
  const content = await call(page, `/api/files/${backupMeta.fileId}/content`);
  assert.equal(content.hash, backupMeta.contentHash); assert.equal(createHash('sha256').update(content.text, 'utf8').digest('hex'), backupMeta.contentHash);
  const careerBackup = { meta: backupMeta, body: content.json };
  assert.equal(careerBackup.body.mode, 'CAREER'); assert.equal(careerBackup.body.state.ui.day, 4); assert.equal(careerBackup.body.revision, '5');
  await button(page, '복원 미리보기 1').click(); await page.getByRole('region', { name: '복원 확인' }).waitFor();
  await page.getByText(backupMeta.contentHash, { exact: true }).waitFor();
  assert.equal(await button(page, '새 저장 슬롯에 복원').isEnabled(), true);
  const restoreReceipt = await loseResponseOnce(page, '**/api/restores', 'restoreRequestId',
    () => button(page, '새 저장 슬롯에 복원').click(), '복원 결과 다시 확인', '새 저장 슬롯에 복원했습니다.', 201);
  const restoredCareer = restoreReceipt.targetSaveId;
  assert.notEqual(restoredCareer, careerId);
  const allA = await call(page, '/api/saves'); assert.equal(allA.json.items.length, 2);
  const copyLabel = allA.json.items.find(item => item.id === restoredCareer)?.summary.displayName;
  assert.equal(copyLabel, `${TEST_NAME} 복원본`);
  assert.equal(allA.json.items.find(item => item.id === careerId).summary.name, TEST_NAME);
  // Delayed open read must not navigate after the user goes back to the original game.
  let releaseOpen, startedOpen;
  const released = new Promise(resolve => { releaseOpen = resolve; });
  const started = new Promise(resolve => { startedOpen = resolve; });
  const targetRead = `**/api/saves/${encodeURIComponent(restoredCareer)}`;
  const delayOpen = async route => { startedOpen(); await released; await route.continue(); };
  await page.route(targetRead, delayOpen);
  await button(page, '복원한 세이브 열기').click(); await started;
  await button(page, '뒤로').click(); await ready(page, 'S03'); assert.equal(routeId(page), careerId);
  const completedRead = page.waitForResponse(response => new URL(response.url()).pathname === `/api/saves/${encodeURIComponent(restoredCareer)}`);
  releaseOpen(); await completedRead; await page.unroute(targetRead, delayOpen);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(routeId(page), careerId, 'late open response must not override current route');
  await page.goto(`${url}#/career/${encodeURIComponent(restoredCareer)}`); await ready(page, 'S03');
  await page.getByRole('heading', { name: TEST_NAME }).waitFor();
  await page.getByRole('region', { name: '최근 기록' }).getByText('4일', { exact: true }).waitFor();
  const original = await call(page, `${careerPath}/career`);
  assert.equal(original.json.revision, '5'); assert.deepEqual(original.json.recentRecords, [{ label: '진행한 날', value: '4일' }]);
  await page.getByRole('radio', { name: '1경기', exact: true }).check();
  await commandClick(page, '진행', 'UI_ADVANCE');
  await page.getByRole('region', { name: '최근 기록' }).getByText('5일', { exact: true }).waitFor();
  const restoredSummary = await call(page, `/api/saves/${encodeURIComponent(restoredCareer)}`);
  assert.equal(restoredSummary.json.summary.displayName, `${TEST_NAME} 복원본`);
  assert.equal(restoredSummary.json.summary.name, TEST_NAME);
  assert.equal((await call(page, `${careerPath}/career`)).json.revision, '5');
  console.log('PASS real S20 UI backup+restore new slot, lost replies replay identical ids, hash+preview, stale open guarded, browser reopened day4/original intact; restored name retained after advancing to day5');
  await button(page, '뒤로').click(); await ready(page, 'S01');
  await page.getByRole('region', { name: '이어하기' }).getByText(copyLabel, { exact: true }).waitFor();
  await button(page, '새 구단').click(); await ready(page, 'S12');
  await page.getByRole('button', { name: 'LG 트윈스', exact: true }).click(); await ready(page, 'S13');
  const clubId = routeId(page);
  await page.getByText('LG 트윈스', { exact: true }).waitFor();
  const clubStart = await commandClick(page, '시즌 시작', 'CLUB_START');
  assert.equal(clubStart.summary.phase, 'SEASON_PROGRESS'); await ready(page, 'S13');
  const clubBefore = await snapshot(page, clubId, 'e2e-club-before', '합성 구단 시작');
  const startDay = clubBefore.body.state.club.progress.nextWorldDay;
  const startRevision = BigInt(clubBefore.body.revision);
  let clubSteps = 0;
  let currentDay = startDay;
  // The engine intentionally chunks expensive simulation (20 innings/1000 PA per command).
  // An individual button click may not close the day; inspect only this disposable DB to
  // verify persisted progress, never assume a successful HTTP response means a day closed.
  for (;clubSteps < 20 && currentDay === startDay; clubSteps++) {
    const label = clubSteps === 0 ? '1일 진행' : '당일 계속 진행';
    const dayReceipt = await commandClick(page, label, 'CLUB_ADVANCE');
    assert.equal(dayReceipt.summary.phase, 'SEASON_PROGRESS'); await ready(page, 'S13');
    const [persisted] = await db.select({ revision: gameSaves.revision, state: gameSaves.state }).from(gameSaves).where(eq(gameSaves.id, clubId));
    currentDay = persisted.state.club.progress.nextWorldDay;
    assert.ok(currentDay === startDay || currentDay === startDay + 1);
    assert.equal(persisted.revision, startRevision + BigInt(clubSteps + 1));
    const progress = dayReceipt.summary.advanceProgress;
    assert.equal(progress.daysClosed, currentDay - startDay);
    assert.equal(progress.nextWorldDay, currentDay);
    await page.getByText(new RegExp(`직전 진행 완료한 날짜: ${progress.daysClosed}일`)).waitFor();
    if (currentDay === startDay) { assert.equal(progress.stopReason, 'CHUNK_LIMIT'); await button(page, '당일 계속 진행').waitFor(); }
    else await button(page, '1일 진행').waitFor();
  }
  assert.equal(currentDay, startDay + 1, 'bounded simulation must close one day');
  const clubAfter = await snapshot(page, clubId, 'e2e-club-after', '합성 구단 진행');
  assert.equal(clubAfter.body.mode, 'CLUB'); assert.equal(clubAfter.body.state.club.userClubId, 'LG');
  assert.equal(clubAfter.body.state.club.progress.nextWorldDay, startDay + 1);
  assert.equal(BigInt(clubAfter.body.revision), startRevision + BigInt(clubSteps));
  assert.ok(Object.keys(clubAfter.body.state.club.records.games).length > Object.keys(clubBefore.body.state.club.records.games).length);
  console.log(`PASS club day ${startDay} → ${currentDay} closed after ${clubSteps} bounded commands; finalized records persisted`);
  await button(page, '리그').click(); await ready(page, 'S18'); await page.getByText(/LG 트윈스.*내 구단/).waitFor();
  await page.goto(`${url}#/club/${encodeURIComponent(clubId)}/S13`); await ready(page, 'S13');
  await button(page, '저장').click(); await ready(page, 'S20');
  await page.getByText(clubAfter.meta.fileName, { exact: true }).waitFor();
  const latest = page.locator('li').filter({ hasText: clubAfter.meta.fileName });
  await latest.getByRole('button', { name: /복원 미리보기/ }).click();
  await page.getByRole('region', { name: '복원 확인' }).waitFor();
  await button(page, '새 저장 슬롯에 복원').click();
  await page.getByRole('region', { name: '복원 완료' }).waitFor();
  await button(page, '복원한 세이브 열기').click(); await ready(page, 'S13');
  const restoredClub = routeId(page); assert.notEqual(restoredClub, clubId);
  await page.getByText('LG 트윈스', { exact: true }).waitFor(); await button(page, '1일 진행').waitFor();
  const reopenedClub = await call(page, `/api/saves/${encodeURIComponent(restoredClub)}/screens/S13`);
  assert.equal(reopenedClub.status, 200); assert.equal(reopenedClub.json.revision, clubAfter.body.revision);
  assert.equal(reopenedClub.json.advanceProgress.daysClosed, 1);
  assert.equal(reopenedClub.json.advanceProgress.nextWorldDay, currentDay);
  await page.getByText(/직전 진행 완료한 날짜: 1일/).waitFor();
  console.log('PASS browser club creation, start, bounded one-day simulation, standings, backup/restore/reopen');
  const b = await openContext('b', false);
  const foreignList = await call(b.page, '/api/saves'); assert.equal(foreignList.status, 200); assert.deepEqual(foreignList.json.items, []);
  await b.page.goto(`${url}#/career/${encodeURIComponent(careerId)}`); await b.page.locator('main[data-screen="S03"][data-state="error"]').waitFor();
  assert.equal(await b.page.getByRole('heading', { name: TEST_NAME }).count(), 0);
  await b.page.goto(`${url}#/play/${encodeURIComponent(careerId)}/S20`); await b.page.locator('main[data-screen="S20"][data-state="error"]').waitFor();
  assert.equal(await button(b.page, '게임 백업 만들기').count(), 0);
  assert.equal(await b.page.getByText(backupMeta.fileName, { exact: true }).count(), 0);
  assert.equal((await call(b.page, `${careerPath}/career`)).status, 404);
  assert.equal((await call(b.page, `/api/saves/${encodeURIComponent(clubId)}/screens/S13`)).status, 404);
  assert.equal((await call(b.page, `/api/files/${careerBackup.meta.fileId}/content`)).status, 403);
  assert.equal((await call(b.page, '/api/restores/preview', { backupId: careerBackup.meta.fileId })).status, 403);
  assert.equal((await call(b.page, '/api/restores', { restoreRequestId: 'foreign-attempt', backupId: careerBackup.meta.fileId, backupHash: careerBackup.meta.contentHash })).status, 403);
  assert.equal((await call(b.page, '/api/saves')).json.items.length, 0);
  console.log('PASS independent synthetic B UI+API: no A saves/records/backup reads or restore access');
  assert.deepEqual(browserErrors, [], 'no uncaught browser exceptions');
  assert.equal([...routeCounts.keys()].filter(key => / 5\d\d$/.test(key)).length, 0, 'no 5xx API responses');
  console.log('API coverage (method / endpoint status count):');
  for (const [route, count] of [...routeCounts.entries()].sort()) console.log(`${route} x${count}`);
  await b.context.close(); await a.context.close();
} finally {
  await browser?.close();
  await vite?.close();
  if (api) await new Promise(resolve => api.close(resolve));
  await client.close();
}
