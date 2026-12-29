// Optional local test: real auth development session, real Vite/Hono/PGlite,
// two isolated synthetic accounts. Settings must never request a save screen.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
process.env.NODE_ENV='development';
for(const key of Object.keys(process.env)) if(key.startsWith('VITE_')) delete process.env[key];
for(const key of ['AUTH_MODE','NEON_AUTH_BASE_URL','DATABASE_URL','DATABASE_URL_DIRECT']) delete process.env[key];
process.env.VITE_API_BASE='/';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createTestDb,seedAllowedSubject}=await import('@playball/db');
const {createApp}=await import('../apps/api/src/app.ts');
const {serve}=await import('@hono/node-server');
const {createServer}=await import('vite');
const root=fileURLToPath(new URL('../',import.meta.url));
const {db,client}=await createTestDb();
const out=process.env.OUT_DIR; if(out) await mkdir(out,{recursive:true});
let server,vite,browser;
try {
 const app=createApp({db,auth:{allowDevBearer:true,neonAuthBaseUrl:''},securityEvents:{enabled:false}});
 const modes=['CAREER','CLUB']; const ids={};
 for(const mode of modes){
  const subject='settings-'+mode;
  await seedAllowedSubject(db,subject,'Synthetic '+mode);
  const headers={Authorization:'Bearer dev:'+subject,'Content-Type':'application/json'};
  const res=await app.request('/api/game-creations',{method:'POST',headers,body:JSON.stringify({creationId:subject,mode})});
  assert.equal(res.status,200);
  const {saveId}=await res.json();ids[mode]=saveId;
  const command=mode==='CAREER'
    ?{type:'UI_SEED',payload:{name:'합성선수',kind:'HITTER',position:'CF',throws:'R',bats:'L',pitchForm:null,archetype:'BALANCED',focus:['CONTACT','POWER','DISCIPLINE','RUNNING']}}
    :{type:'CLUB_CREATE',payload:{worldKey:'kbo-club',seed:'synthetic-settings',difficulty:'REALISTIC',clubId:'LG'}};
  const seed=await app.request('/api/saves/'+saveId+'/commands',{method:'POST',headers,body:JSON.stringify({commandId:subject+'-seed',expectedRevision:0,...command})});
  assert.equal(seed.status,200,mode+' seed');
 }
 server=serve({fetch:app.fetch,hostname:'127.0.0.1',port:0});
 if(!server.listening) await new Promise((ok,fail)=>server.once('listening',ok).once('error',fail));
 vite=await createServer({root:resolve(root,'apps/web'),configFile:false,envFile:false,mode:'development',cacheDir:resolve(root,'.local-settings-vite'),logLevel:'error',server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,proxy:{'/api':{target:'http://127.0.0.1:'+server.address().port}}}});
 await vite.listen();const url='http://127.0.0.1:'+vite.httpServer.address().port+'/';
 browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}:{});
 for(const [mode,width,height] of [['CAREER',320,568],['CLUB',390,844]]){
  const ctx=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'});
  await ctx.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await ctx.addInitScript(subject=>sessionStorage.setItem('playball.jwt','dev:'+subject),'settings-'+mode);
  const p=await ctx.newPage();let calls=[];p.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))calls.push(new URL(r.url()).pathname)});
  const ready=id=>p.locator('[data-screen='+id+'][data-state=ready]').waitFor();
  const btn=name=>p.getByRole('button',{name,exact:true});
  await p.goto(url);await ready('S01'); await btn('이어하기').waitFor();
  await btn('설정').focus();await p.keyboard.press('Enter');await ready('S21');
  const settings=p.getByRole('region',{name:'설정 안내'}); await settings.waitFor();
  assert.equal(await settings.evaluate(el=>el===document.activeElement),true);
  assert.equal(await p.evaluate(()=>scrollY),0);
  assert.match(await p.getByRole('region',{name:'설정 안내'}).innerText(),/아직 제공하지 않습니다/);
  assert.equal(await p.getByText(/상단의 계정 관리 메뉴/).count(),1);
  assert.equal(await p.getByRole('navigation',{name:'계정 관리'}).getByRole('button',{name:'로그아웃'}).count(),1);
  assert.equal(calls.some(path=>path.endsWith('/screens/S21')),false);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  if(out) await p.screenshot({path:resolve(out,mode+'-settings.png')});
  await btn('뒤로').click();await ready('S01');await btn('이어하기').click();await ready(mode==='CLUB'?'S13':'S03');
  if(mode==='CAREER'){
   await btn('설정').click();await ready('S21');await btn('홈으로 돌아가기').click();await ready('S01');
  }else{
   // Deep-link S21 from a previously opened club is still a truthful account page.
   await p.evaluate(id=>location.hash='#/play/'+id+'/S21',ids[mode]);await ready('S21');
   await btn('홈으로 돌아가기').click();await ready('S01');await btn('이어하기').click();await ready('S13');
  }
  assert.equal(calls.some(path=>path.endsWith('/screens/S21')),false);
  assert.equal(calls.some(path=>mode==='CLUB'&&path.endsWith('/career')),false);
  console.log('PASS',mode,width,'Home settings, keyboard/back, actual resumed save, no unsupported API or false account controls');
  await ctx.close();
 }
}finally{await browser?.close();await vite?.close();if(server)await new Promise(r=>server.close(r));await client.close()}
