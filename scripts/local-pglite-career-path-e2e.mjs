// Optional local-only representative M4/M5 career UI shell verification, not a full gameplay engine test.
// Build workspace dependencies first, then node --import tsx scripts/local-pglite-career-path-e2e.mjs.
// Optional PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs and CHROMIUM_BIN=/path/to/chromium.
// Synthetic disposable PGlite, loopback-only Vite/Hono, no live DB/auth/external data.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
process.env.NODE_ENV='development';
for (const key of Object.keys(process.env)) if (key.startsWith('VITE_')) delete process.env[key];
for (const key of ['AUTH_MODE','NEON_AUTH_BASE_URL','DATABASE_URL','DATABASE_URL_DIRECT']) delete process.env[key];
process.env.VITE_API_BASE='/'; process.env.VITE_DEV_TOKEN='dev:path-fixture';
const { chromium }=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const { createTestDb, seedAllowedSubject }=await import('@playball/db');
const { createApp }=await import('../apps/api/src/app.ts');
const { serve }=await import('@hono/node-server');
const { createServer }=await import('vite');
const root=fileURLToPath(new URL('../',import.meta.url));
const { db, client }=await createTestDb();
let server,vite,browser;
const routes=new Map(), browserErrors=[];
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const radio=(page,name)=>page.getByRole('radio',{name,exact:true});
const ready=(page,screen)=>page.locator(`main[data-screen="${screen}"][data-state="ready"]`).waitFor();
const routeId=page=>decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
const focused=locator=>locator.evaluate(el=>el===document.activeElement);
async function tabTo(page,locator){
  await locator.waitFor();
  for(let n=0;n<14;n++){
    if(await focused(locator)) return n;
    await page.keyboard.press('Tab');
  }
  assert.fail('Target unreachable with forward Tab');
}
async function chooseKeyboard(page,optionName){
  const control=radio(page,optionName);
  await tabTo(page,control); await page.keyboard.press('Space');
  assert.ok(await control.isChecked());
  const confirm=button(page,'확정'); assert.ok(await confirm.isEnabled());
  await tabTo(page,confirm);
}
async function call(page,path,payload){
  return page.evaluate(async({path,payload})=>{
    const token=sessionStorage.getItem('playball.jwt');
    if(token!=='dev:path-fixture')throw new Error('Synthetic test identity unavailable');
    const res=await fetch(path,{method:payload===undefined?'GET':'POST',headers:{Authorization:`Bearer ${token}`,...(payload===undefined?{}:{'Content-Type':'application/json'})},...(payload===undefined?{}:{body:JSON.stringify(payload)})});
    return {status:res.status,json:await res.json()};
  },{path,payload});
}
const commandResponse=(page,type)=>page.waitForResponse(res=>new URL(res.url()).pathname.endsWith('/commands')&&res.request().method()==='POST'&&res.request().postDataJSON()?.type===type);
async function commandEnter(page, buttonName, type){
  const control=button(page,buttonName); await control.focus();
  const response=commandResponse(page,type); await page.keyboard.press('Enter');
  const receipt=await response; assert.equal(receipt.status(),200); return {body:receipt.request().postDataJSON(),json:await receipt.json()};
}
function countResponse(response){
  const path=new URL(response.url()).pathname;
  if(!path.startsWith('/api/'))return;
  const pattern=path.replace(/\/saves\/[^/]+/g,'/saves/:id');
  const name=`${response.request().method()} ${pattern} ${response.status()}`; routes.set(name,(routes.get(name)||0)+1);
}
const NAME='합성진로';
try{
  await seedAllowedSubject(db,'path-fixture','Synthetic path');
  const app=createApp({db,auth:{allowDevBearer:true,neonAuthBaseUrl:''},securityEvents:{enabled:false}});
  server=serve({fetch:app.fetch,hostname:'127.0.0.1',port:0});
  if(!server.listening)await new Promise((ok,fail)=>server.once('listening',ok).once('error',fail));
  const api=`http://127.0.0.1:${server.address().port}`;
  vite=await createServer({root:resolve(root,'apps/web'),configFile:false,envFile:false,mode:'development',cacheDir:resolve(root,'.local-path-vite'),logLevel:'error',server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,proxy:{'/api':{target:api}}}});
  await vite.listen(); const url=`http://127.0.0.1:${vite.httpServer.address().port}/`;
  browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}:{});
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  await context.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
  const page=await context.newPage(); page.setDefaultTimeout(90_000);
  page.on('pageerror',error=>browserErrors.push(error.name)); page.on('response',countResponse);
  await page.goto(url); await page.locator('main[data-screen="LOGIN"]').waitFor(); await button(page,'개발 토큰으로 계속').click(); await ready(page,'S01');
  await button(page,'새 커리어').click(); await ready(page,'S02');
  await page.getByLabel('이름',{exact:true}).fill(NAME); await button(page,'다음').click();
  const pick=async locator=>{await locator.focus();await page.keyboard.press('Space');};
  await pick(radio(page,'타자'));await button(page,'다음').click();
  await pick(page.getByRole('group',{name:'포지션',exact:true}).getByRole('radio').first());await button(page,'다음').click();
  await pick(page.getByRole('group',{name:'던지는 손'}).getByRole('radio').first());await pick(page.getByRole('group',{name:'치는 쪽'}).getByRole('radio').first());await button(page,'다음').click();
  await pick(page.getByRole('group',{name:'유형',exact:true}).getByRole('radio').first());await button(page,'다음').click();
  for(let i=0;i<4;i++)await pick(page.getByRole('group',{name:/집중 육성/}).getByRole('checkbox').nth(i));
  await button(page,'다음').click();await page.getByRole('region',{name:'생성 확인'}).waitFor();
  await button(page,'이 선수로 시작').click();await ready(page,'S03');await page.getByRole('heading',{name:NAME}).waitFor();
  const saveId=routeId(page),savePath=`/api/saves/${encodeURIComponent(saveId)}`;
  const career=async()=>{const r=await call(page,`${savePath}/career`);assert.equal(r.status,200);return r.json;};
  const revision=async()=>{const r=await call(page,savePath);assert.equal(r.status,200);return r.json.revision;};
  const dayText=day=>page.getByRole('region',{name:'최근 기록'}).getByText(`${day}일`,{exact:true}).waitFor();
  assert.equal(await revision(),'1');
  for(let n=1;n<=3;n++){
    await radio(page,'1주일').check();
    const a=await commandEnter(page,'진행','UI_ADVANCE');assert.equal(a.body.payload.mode,'ONE_WEEK');assert.equal(a.body.expectedRevision,n);
    assert.equal(a.json.revision,String(n+1));assert.equal(a.json.summary.day,n*7);
    await ready(page,'S03');await dayText(n*7);
  }
  const settled=await career();assert.deepEqual(settled.recentRecords,[{label:'진행한 날',value:'21일'}]);assert.equal(settled.revision,'4');
  assert.deepEqual(settled.nextActions.map(a=>a.id),['open:S04']);
  console.log('PASS actual browser creation + weekly shell advances day 0→7→14→21, revision 1→4, settlement only');
  await button(page,'고교 결산').focus();await page.keyboard.press('Enter');await ready(page,'S04');
  assert.equal(await revision(),'4','route view must not mutate');
  await page.getByText('.312',{exact:true}).waitFor();assert.ok(await button(page,'확정').isDisabled());
  await chooseKeyboard(page,'졸업 진로로');
  const pattern='**/api/saves/**/commands';const submitted=[];let firstReceipt;
  const loseFirst=async route=>{
    if(route.request().method()!=='POST'||route.request().postDataJSON()?.type!=='UI_CHOOSE')return route.continue();
    submitted.push(route.request().postDataJSON());
    if(submitted.length!==1)return route.continue();
    const actual=await route.fetch();assert.equal(actual.status(),200);firstReceipt=await actual.json();await route.abort('failed');
  };
  await page.route(pattern,loseFirst);
  try{
    await page.keyboard.press('Enter');await page.locator('main[data-screen="S04"][data-state="error"]').waitFor();
    assert.ok(await radio(page,'졸업 진로로').isChecked());assert.ok(await button(page,'확정').isEnabled());assert.equal(await revision(),'5');
    await tabTo(page,button(page,'확정'));const replay=commandResponse(page,'UI_CHOOSE');await page.keyboard.press('Enter');const response=await replay;
    assert.equal(response.status(),200);assert.deepEqual(await response.json(),firstReceipt);assert.deepEqual(submitted[0],submitted[1]);
    assert.equal(submitted[0].expectedRevision,4);assert.equal(firstReceipt.revision,'5');assert.deepEqual(firstReceipt.next,{kind:'screen',screenId:'S28'});
    await ready(page,'S28');assert.equal(await revision(),'5');
  }finally{await page.unroute(pattern,loseFirst);}
  console.log('PASS S04 keyboard settlement choice, committed lost reply remains S04/error, same ID+revision replay routes S28 once');
  const us=radio(page,'미국 제안 조회');assert.ok(await us.isDisabled());
  const why=await us.getAttribute('aria-describedby');assert.ok(why&&await page.locator(`#${why}`).textContent()==='유효 미국 제안이 없습니다.');
  assert.ok(await button(page,'확정').isDisabled());
  const noUS=await call(page,`${savePath}/commands`,{commandId:'unsupported-us',expectedRevision:5,type:'UI_CHOOSE',payload:{screenId:'S28',optionId:'us'}});
  assert.equal(noUS.status,400);assert.equal(await revision(),'5');
  await chooseKeyboard(page,'드래프트 참가');assert.equal(await revision(),'5','radio selection is read-only until explicit confirm');
  const draft=commandResponse(page,'UI_CHOOSE');await page.keyboard.press('Enter');const d=await draft;
  assert.equal(d.status(),200);const draftReceipt=await d.json();assert.equal(draftReceipt.revision,'6');assert.deepEqual(draftReceipt.next,{kind:'screen',screenId:'S05'});
  await ready(page,'S05');await page.getByText('KBO 3라운드 · 가상구단',{exact:true}).waitFor();
  await page.reload();await ready(page,'S05');assert.equal(await revision(),'6');assert.ok(await button(page,'확정').isDisabled());
  console.log('PASS S28 read-only keyboard selection and reasoned disabled US, draft choose→S05, reload retains revision and clears selection');
  const college=await call(page,`${savePath}/screens/S34`);assert.equal(college.status,200);assert.match(college.json.notice,/M5 셸/);assert.deepEqual(college.json.options.map(o=>o.id),['back']);
  const unsupportedEnrollment=await call(page,`${savePath}/commands`,{commandId:'unsupported-enroll',expectedRevision:6,type:'UI_CHOOSE',payload:{screenId:'S34',optionId:'enroll'}});
  assert.equal(unsupportedEnrollment.status,400);assert.equal(await revision(),'6');
  console.log('LIMIT college S34 is read/back-only M5 stub; unsupported enrollment rejected; settlement/draft values are shell placeholders');
  // A bookmarked decision for an old phase remains readable, but cannot be confirmed.
  await page.goto(`${url}#/play/${encodeURIComponent(saveId)}/S04`);await ready(page,'S04');
  const staleRadio=radio(page,'졸업 진로로');assert.ok(await staleRadio.isDisabled());assert.ok(await button(page,'확정').isDisabled());
  assert.ok(await staleRadio.getAttribute('aria-describedby'));await page.getByText('.312',{exact:true}).waitFor();
  await page.getByText('현재 진행 단계에서는 선택할 수 없습니다.',{exact:true}).waitFor();
  const stale=await call(page,`${savePath}/commands`,{commandId:'stale-settlement-choice',expectedRevision:6,type:'UI_CHOOSE',payload:{screenId:'S04',optionId:'to-path'}});
  assert.equal(stale.status,400);assert.equal(await revision(),'6');
  console.log('PASS stale S04 deep link read-only: reasoned disabled choice/confirm, direct write 400 and unchanged revision');
  await page.goto(`${url}#/play/${encodeURIComponent(saveId)}/S05`);await ready(page,'S05');await chooseKeyboard(page,'수락');
  const accept=commandResponse(page,'UI_CHOOSE');await page.keyboard.press('Enter');const accepted=await accept;assert.equal(accepted.status(),200);assert.equal((await accepted.json()).revision,'7');
  await ready(page,'S03');await dayText(21);await button(page,'계약 제안').waitFor();
  await button(page,'계약 제안').focus();await page.keyboard.press('Enter');await ready(page,'S08');await page.getByText('연봉 4,500만 · 1년 · 육성',{exact:true}).waitFor();
  assert.equal(await revision(),'7');
  await button(page,'뒤로').click();await ready(page,'S03');await button(page,'뒤로').click();await ready(page,'S01');
  await page.reload();await ready(page,'S01');await page.locator('#home-hero-resume-context').getByText(NAME,{exact:true}).waitFor();
  await button(page,'이어하기').focus();await page.keyboard.press('Enter');await ready(page,'S03');await dayText(21);await button(page,'계약 제안').waitFor();
  assert.equal(routeId(page),saveId);const reopened=await career();assert.equal(reopened.revision,'7');assert.deepEqual(reopened.recentRecords,[{label:'진행한 날',value:'21일'}]);
  console.log('PASS actual S05 accept→contract offer S08 (read only), home reload/continue restores day21, same save/name and revision7');
  assert.deepEqual(browserErrors,[]);assert.ok([...routes].every(([k])=>! / 5\d\d$/.test(k)));
  for(const [name,count]of [...routes].sort())console.log(`${name} x${count}`);
  await context.close();
}finally{await browser?.close();await vite?.close();if(server)await new Promise(ok=>server.close(ok));await client.close();}
