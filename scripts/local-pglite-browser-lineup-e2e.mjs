// Optional local integration: real Vite + Hono + disposable PGlite, no live credentials.
// Build workspace dependencies first, then node --import tsx scripts/local-pglite-browser-lineup-e2e.mjs.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

process.env.NODE_ENV = 'development';
for (const key of ['AUTH_MODE','NEON_AUTH_BASE_URL','DATABASE_URL','DATABASE_URL_DIRECT']) delete process.env[key];
for (const key of Object.keys(process.env)) if (key.startsWith('VITE_')) delete process.env[key];
process.env.VITE_API_BASE = '/';
process.env.VITE_DEV_TOKEN = 'dev:lineup-synthetic-owner';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { createTestDb, seedAllowedSubject } = await import('@playball/db');
const { createApp } = await import('../apps/api/src/app.ts');
const { serve } = await import('@hono/node-server');
const { createServer } = await import('vite');
const root = fileURLToPath(new URL('../', import.meta.url));
const output = process.env.OUT_DIR || await mkdtemp(join(tmpdir(), 'playball-lineup-e2e-'));
const cacheDir = await mkdtemp(join(tmpdir(), 'playball-lineup-vite-'));
const { db, client } = await createTestDb();
let api, vite, browser;
const errors = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const ready = screen => page.locator(`main[data-screen="${screen}"][data-state="ready"]`).waitFor();
let page;
const press = async name => { await button(page,name).focus(); await page.keyboard.press('Enter'); };
const lineupList = () => page.getByRole('list', { name: '선발·타순·불펜', exact: true });
const rowData = () => lineupList().locator('li').evaluateAll(items => items.map(item => ({ label: item.querySelector('span')?.textContent, value: item.querySelector('strong')?.textContent })));
const viewportCheck = async () => {
  const result = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    commandHeights: [...document.querySelectorAll('nav[aria-label="명령"] button')].map(el=>Math.round(el.getBoundingClientRect().height)) }));
  assert.equal(result.width,result.scrollWidth);assert.ok(result.commandHeights.every(height=>height>=44));return result;
};
async function readActualLineup(saveId){
  const dto=await page.evaluate(async path=>{const token=sessionStorage.getItem('playball.jwt');if(!token?.startsWith('dev:lineup-synthetic-'))throw new Error('Synthetic identity missing');const response=await fetch(path,{headers:{Authorization:`Bearer ${token}`}});if(!response.ok)throw new Error('S15 request failed');return response.json()},`/api/saves/${encodeURIComponent(saveId)}/screens/S15`);
  assert.deepEqual(await rowData(),dto.lines,'rendered list must exactly match the server read projection');return dto;
}
async function command(label,type,act){
  const [response] = await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/commands')&&r.request().method()==='POST'&&r.request().postDataJSON().type===type),
    act(),
  ]);
  assert.equal(response.status(),200,`${label} API command`);await ready('S15');return response.json();
}
try{
  await mkdir(output,{recursive:true});await seedAllowedSubject(db,'lineup-synthetic-owner','Synthetic lineup test');
  const app=createApp({db,auth:{allowDevBearer:true,neonAuthBaseUrl:''}});
  api=serve({fetch:app.fetch,hostname:'127.0.0.1',port:0});if(!api.listening)await new Promise((r,j)=>api.once('listening',r).once('error',j));
  const apiUrl=`http://127.0.0.1:${api.address().port}`;
  vite=await createServer({root:resolve(root,'apps/web'),configFile:false,envFile:false,mode:'development',cacheDir,logLevel:'error',server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,proxy:{'/api':{target:apiUrl}}}});
  await vite.listen();const origin=`http://127.0.0.1:${vite.httpServer.address().port}/`;
  browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}:{});
  const context=await browser.newContext({viewport:{width:320,height:568},hasTouch:true,reducedMotion:'reduce'});
  await context.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  page=await context.newPage();page.setDefaultTimeout(60_000);page.on('pageerror',error=>errors.push(error.name));await page.goto(origin);
  await page.locator('main[data-screen="LOGIN"]').waitFor();await press('개발 토큰으로 계속');await ready('S01');
  await press('새 구단');await ready('S12');await press('LG 트윈스');await ready('S13');
  const saveId=decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
  await press('라인업');await ready('S15');await lineupList().waitFor();await page.evaluate(()=>document.fonts.ready);
  const preview=await readActualLineup(saveId);assert.equal(preview.lines.length,11);assert.equal(preview.lines[0].label,'자동 선발');assert.equal(preview.lines[1].label,'타순 1번');assert.equal(preview.lines[9].label,'타순 9번');assert.deepEqual(preview.lines.at(-1),{label:'불펜',value:'편성 없음'});
  const previewMetrics=await viewportCheck();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:join(output,'preview-320.png'),fullPage:true});
  await button(page,'자동 편성').focus();assert.equal(await button(page,'자동 편성').evaluate(el=>el===document.activeElement),true);await page.screenshot({path:join(output,'lineup-keyboard-focus-320.png')});
  await command('자동 편성','CLUB_LINEUP',()=>page.keyboard.press('Enter'));assert.equal((await readActualLineup(saveId)).lines[0].label,'저장된 선발');
  await command('불펜 자동','CLUB_BULLPEN',async()=>{await button(page,'불펜 자동').focus();await page.keyboard.press('Space')});
  const saved320=await readActualLineup(saveId);assert.equal(saved320.lines.length,18);
  for(const [label,count] of [['마무리',1],['셋업',2],['중간계투',4],['롱릴리프',1]])assert.equal(saved320.lines.filter(row=>row.label===`불펜 · ${label}`).length,count);
  assert.ok(saved320.lines.every(row=>row.value&&row.value!=='선수명 확인 불가'));
  const saved320Metrics=await viewportCheck();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:join(output,'saved-lineup-320.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>scrollTo(0,0));const saved390Metrics=await viewportCheck();assert.deepEqual((await readActualLineup(saveId)).lines,saved320.lines);await page.screenshot({path:join(output,'saved-lineup-390.png'),fullPage:true});
  await command('불펜 해제','CLUB_BULLPEN',()=>button(page,'불펜 해제').tap());assert.deepEqual((await readActualLineup(saveId)).lines.at(-1),{label:'불펜',value:'편성 없음'});
  await command('라인업 해제','CLUB_LINEUP',()=>button(page,'라인업 해제').tap());assert.equal((await readActualLineup(saveId)).lines[0].label,'자동 선발');
  assert.equal(await page.locator('[draggable="true"]').count(),0);assert.deepEqual(errors,[]);
  await writeFile(join(output,'metrics.json'),JSON.stringify({preview320:previewMetrics,saved320:saved320Metrics,saved390:saved390Metrics,numberedBatters:9,bullpenAssignments:8,keyboardAutoAndBullpen:true,touchClear:true,readProjectionExact:true},null,2));
  console.log(`PASS real Vite + Hono/PGlite S15 at 320/390: numbered names, 8 named bullpen slots, keyboard apply, touch clear, no overflow; evidence: ${output}`);
  await context.close();
}finally{await browser?.close();await vite?.close();if(api)await new Promise(r=>api.close(r));await client.close();}
