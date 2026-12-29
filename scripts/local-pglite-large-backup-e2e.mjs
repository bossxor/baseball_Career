// Optional local-only mixed-size backup regression. Build workspace dependencies first.
// Run: node --import tsx scripts/local-pglite-large-backup-e2e.mjs
// Optional: PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs, CHROMIUM_BIN=/path/to/chromium.
// API/Vite on ephemeral loopback ports; synthetic disposable PGlite only. No managed auth/live DB fallback.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
process.env.NODE_ENV = 'development';
for (const key of Object.keys(process.env)) if (key.startsWith('VITE_')) delete process.env[key];
for (const key of ['AUTH_MODE', 'NEON_AUTH_BASE_URL', 'DATABASE_URL', 'DATABASE_URL_DIRECT']) delete process.env[key];
process.env.VITE_API_BASE = '/'; process.env.VITE_DEV_TOKEN = 'dev:large-fixture-a';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { createTestDb, seedAllowedSubject, gameSaves, privateFiles } = await import('@playball/db');
const { eq, and, sql } = await import('drizzle-orm');
const { createApp } = await import('../apps/api/src/app.ts');
const { serve } = await import('@hono/node-server');
const { createServer } = await import('vite');
const root = fileURLToPath(new URL('../', import.meta.url));
const { db, client } = await createTestDb();
const cap = 10 * 1024 * 1024;
const owner = 'large-fixture-a', other = 'large-fixture-b';
const legacyId = 'legacy-large-fixture', legacyName = '보존된_대용량_합성.json';
const errors = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const ready = page => page.locator('main[data-screen="S20"][data-state="ready"]').waitFor();
let server, vite, browser;
const auth = subject => ({ Authorization: `Bearer dev:${subject}`, 'Content-Type': 'application/json' });
try {
  await seedAllowedSubject(db, owner, 'Synthetic owner'); await seedAllowedSubject(db, other, 'Synthetic other');
  const app = createApp({ db, auth: { allowDevBearer: true, neonAuthBaseUrl: '' }, securityEvents: { enabled: false } });
  const create = await app.request('/api/game-creations', { method:'POST', headers:auth(owner), body:JSON.stringify({ creationId:'large-fixture-save', mode:'CAREER' }) });
  assert.equal(create.status,200); const { saveId } = await create.json();
  const savePath = `/api/saves/${encodeURIComponent(saveId)}`;
  const seed = await app.request(`${savePath}/commands`, { method:'POST', headers:auth(owner), body:JSON.stringify({
    commandId:'seed',expectedRevision:0,type:'UI_SEED',payload:{ name:'합성백업',kind:'HITTER',position:'CF',throws:'R',bats:'L',pitchForm:null,archetype:'BALANCED',focus:['CONTACT','POWER','DISCIPLINE','RUNNING'] },
  }) });
  assert.equal(seed.status,200);
  server = serve({ fetch:app.fetch, hostname:'127.0.0.1', port:0 });
  if (!server.listening) await new Promise((ok, fail) => server.once('listening',ok).once('error',fail));
  const api = `http://127.0.0.1:${server.address().port}`;
  vite = await createServer({ root:resolve(root,'apps/web'), configFile:false, envFile:false, mode:'development',
    cacheDir:resolve(root,'.local-large-backup-vite'), logLevel:'error', server:{ host:'127.0.0.1',port:0,strictPort:true,hmr:false,proxy:{ '/api': { target:api } } } });
  await vite.listen();
  const url = `http://127.0.0.1:${vite.httpServer.address().port}/`;
  browser = await chromium.launch(process.env.CHROMIUM_BIN ? { executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage'] } : {});
  async function contextFor(subject) {
    const context = await browser.newContext({ viewport:{width:390,height:844}, reducedMotion:'reduce' });
    await context.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    // Only synthetic local dev token; do not route a genuine login or store real credentials.
    await context.addInitScript(token => sessionStorage.setItem('playball.jwt', token), `dev:${subject}`);
    const page = await context.newPage(); page.setDefaultTimeout(90_000);
    page.on('pageerror', error => errors.push(error.name));
    await page.goto(`${url}#/play/${encodeURIComponent(saveId)}/S20`);
    return { context, page };
  }
  const a = await contextFor(owner);
  const page = a.page; await ready(page);
  await button(page,'게임 백업 만들기').click();
  await page.getByText('게임 백업이 준비되었습니다:',{exact:false}).waitFor(); await ready(page);
  const smallRes = await app.request(`${savePath}/backups`,{ headers:auth(owner) }); const small = (await smallRes.json()).items[0];
  assert.equal(small.restorePolicy,'INLINE_V1'); assert.ok(small.byteSize <= cap);

  // Model legacy oversized data in a throwaway DB only. Existing older files must remain untouched.
  const [source] = await db.select().from(gameSaves).where(eq(gameSaves.id,saveId));
  const largeState = { ...source.state, localSyntheticPadding:'x'.repeat(cap+128) };
  await db.update(gameSaves).set({state:largeState}).where(eq(gameSaves.id,saveId));
  const body = `${JSON.stringify({schemaVersion:1,kind:'BACKUP',saveId,mode:'CAREER',revision:source.revision.toString(),phase:source.phase,summary:source.summary,state:largeState,capturedAt:new Date().toISOString()})}\n`;
  const legacyHash = createHash('sha256').update(body).digest('hex'), byteSize = Buffer.byteLength(body,'utf8');
  assert.ok(byteSize > cap);
  await db.insert(privateFiles).values({id:legacyId,ownerId:owner,saveId,kind:'BACKUP',status:'READY',mime:'application/json; charset=utf-8',byteSize,contentHash:legacyHash,body,fileName:legacyName,requestId:'old-legacy-request'});
  await button(page,'백업 목록 다시 확인').click(); await ready(page);
  const legacy = page.getByRole('listitem').filter({hasText:legacyName});
  const smallItem = page.getByRole('listitem').filter({hasText:small.fileName});
  await legacy.getByText(/대용량 백업 · 보존 중/).waitFor(); await legacy.getByText(/관리형 복원이 필요합니다/).waitFor();
  const disabled = legacy.getByRole('button',{name:/복원 미리보기/}); const usable = smallItem.getByRole('button',{name:/복원 미리보기/});
  assert.equal(await disabled.isDisabled(),true); assert.equal(await usable.isEnabled(),true);
  await button(page,'백업 목록 다시 확인').focus(); await page.keyboard.press('Tab');
  assert.equal(await usable.evaluate(el => el===document.activeElement),true,'disabled legacy restore is skipped by keyboard; small backup is reachable');
  await page.keyboard.press('Enter'); await page.getByRole('region',{name:'복원 확인'}).waitFor();
  assert.equal(await button(page,'새 저장 슬롯에 복원').isEnabled(),true);
  await button(page,'취소').click(); await ready(page);
  console.log('PASS mixed legacy managed-only + inline backup list, keyboard skips legacy and opens inline preview');

  const result = page.waitForResponse(response => new URL(response.url()).pathname===`${savePath}/backups` && response.request().method()==='POST');
  await button(page,'게임 백업 만들기').click(); const denial=await result; assert.equal(denial.status(),413); assert.equal((await denial.json()).code,'FILE_TOO_LARGE');
  await page.getByText(/새 게임 백업을 만들지 못했습니다/).waitFor(); await ready(page);
  assert.equal(await page.getByText('게임 백업이 준비되었습니다:',{exact:false}).count(),0,'previous success cannot be attributed to new rejected backup');
  assert.equal(await button(page,'게임 백업 만들기').isEnabled(),true,'known rejection clears uncertain creation intent');
  assert.equal(await usable.isEnabled(),true);
  const rows = () => db.select({id:privateFiles.id,size:privateFiles.byteSize,hash:privateFiles.contentHash}).from(privateFiles).where(and(eq(privateFiles.ownerId,owner),eq(privateFiles.saveId,saveId)));
  assert.equal((await rows()).length,2,'rejection did not create a third file');
  const [unchanged] = await db.select({revision:gameSaves.revision,paddingBytes:sql`octet_length(${gameSaves.state}->>'localSyntheticPadding')`}).from(gameSaves).where(eq(gameSaves.id,saveId));
  assert.equal(unchanged.revision,source.revision); assert.equal(Number(unchanged.paddingBytes),cap+128);
  console.log('PASS oversized new backup rejected 413; previous success cleared, no new file, original and small backup usable');

  // Replay a prior legacy request id. The test fixture links the newly observed synthetic id
  // to an existing synthetic row before the local API evaluates the replay; no new file is made.
  const matcher = '**/api/saves/**/backups';
  const linkPrior = async route => {
    if (route.request().method()==='POST') await db.update(privateFiles).set({requestId:route.request().postDataJSON().requestId}).where(eq(privateFiles.id,legacyId));
    await route.continue();
  };
  await page.route(matcher,linkPrior);
  try {
    const replay = page.waitForResponse(response => new URL(response.url()).pathname===`${savePath}/backups` && response.request().method()==='POST');
    await button(page,'게임 백업 만들기').click(); const replayed=await replay; assert.equal(replayed.status(),200); assert.equal((await replayed.json()).restorePolicy,'SERVER_RESTORE_REQUIRED');
    await page.getByText(/보존된 대용량 백업을 확인했습니다/).waitFor(); await ready(page);
    assert.equal(await page.getByText('게임 백업이 준비되었습니다:',{exact:false}).count(),0);
    assert.equal(await disabled.isDisabled(),true); assert.equal(await usable.isEnabled(),true); assert.equal((await rows()).length,2);
  } finally { await page.unroute(matcher,linkPrior); }
  console.log('PASS legacy 200 idempotent metadata replay is not misreported as new usable backup');

  const ownerList = await app.request(`${savePath}/backups`,{headers:auth(owner)}); assert.equal(ownerList.status,200);
  const policies = (await ownerList.json()).items.map(item=>item.restorePolicy).sort(); assert.deepEqual(policies,['INLINE_V1','SERVER_RESTORE_REQUIRED']);
  const preview = await app.request('/api/restores/preview',{method:'POST',headers:auth(owner),body:JSON.stringify({backupId:legacyId})});
  assert.equal(preview.status,422); assert.equal((await preview.json()).code,'BACKUP_REQUIRES_SERVER_RESTORE');
  const download = await app.request(`/api/files/${legacyId}/content`,{headers:auth(owner)}); assert.equal(download.status,422); assert.equal((await download.json()).code,'BACKUP_REQUIRES_SERVER_RESTORE');
  const foreign = await app.request('/api/restores/preview',{method:'POST',headers:auth(other),body:JSON.stringify({backupId:legacyId})}); assert.equal(foreign.status,403);
  const b = await contextFor(other);
  await b.page.locator('main[data-screen="S20"][data-state="error"]').waitFor();
  assert.equal(await b.page.getByText(legacyName,{exact:true}).count(),0); assert.equal(await b.page.getByText(small.fileName,{exact:true}).count(),0);
  assert.equal(await button(b.page,'게임 백업 만들기').count(),0);
  const final = await rows(); assert.equal(final.length,2); assert.equal(final.find(row=>row.id===legacyId)?.hash,legacyHash);
  assert.deepEqual(errors,[],'no uncaught browser exceptions');
  console.log('PASS owner-only metadata, no managed payload access, foreign denial and retained legacy hash');
  await b.context.close(); await a.context.close();
} finally {
  await browser?.close(); await vite?.close(); if(server) await new Promise(ok=>server.close(ok)); await client.close();
}
