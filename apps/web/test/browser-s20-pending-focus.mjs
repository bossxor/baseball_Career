// Optional local-only UI regression; in-memory synthetic API, no account/backend.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const source=process.env.CAREER_BROWSER_SOURCE||fileURLToPath(new URL('../src/',import.meta.url));
const out=process.env.OUT_DIR||'/tmp/playball-s20-browser'; await mkdir(out,{recursive:true});
const compiled=await build({stdin:{contents:`
import {createRoot} from 'react-dom/client';
import {App} from './App.js';
import {createFixtureApi} from './fixtures.js';
import './styles.css';
const api=createFixtureApi();
(async()=>{
 const {saveId}=await api.create({kind:'HITTER',position:'1B',throws:'R',bats:'R',pitchForm:null,archetype:'demo',focus:[],commandId:'local-fixture-a',name:'합성 선수'});
 const {act}=api;
 let rev='1';
 window.fixture={saveId,reads:0,backups:0,held:false,release:null};
 api.act=async(...args)=>{
   await new Promise(resolve=>{window.fixture.held=true;window.fixture.release=resolve});
   window.fixture.held=false;const result=await act(...args);rev='2';return result;
 };
 const hash='a'.repeat(64);
 const meta={fileId:'small',saveId,kind:'BACKUP',status:'READY',fileName:'합성_백업.json',contentHash:hash,byteSize:122,createdAt:'2026-12-29T00:00:00Z',expiresAt:null};
 const large={...meta,fileId:'large',fileName:'보존된_대용량_합성백업_매우긴파일명.json',byteSize:12*1024*1024,restorePolicy:'SERVER_RESTORE_REQUIRED'};
 api.privateFiles={
   save:async(id)=>{window.fixture.reads++;return {saveId:id,mode:'CAREER',title:'합성 선수',revision:rev,updatedAt:'2026-12-29T00:00:00Z'}},
   backups:async()=>{window.fixture.backups++;return [large,meta]},
   createBackup:async()=>meta,
   previewRestore:async()=>({backupId:'small',contentHash:hash,sourceSaveId:saveId,sourceRevision:'1',schemaVersion:1,supportedVersions:[1],targetSlotAvailable:true,blockingReasons:[]}),
   activateRestore:async()=>({restoreRequestId:'synthetic',sourceBackupId:'small',targetSaveId:'copy',status:'ACTIVATED'}),
 };
 location.hash='#/career/'+saveId;
 createRoot(document.getElementById('root')).render(<App api={api}/>);
})();
`,loader:'tsx',resolveDir:source},bundle:true,write:false,format:'esm',jsx:'automatic',outdir:'/virtual-out',entryNames:'fixture',external:['/art/*','/fonts/*'],define:{'process.env.NODE_ENV':JSON.stringify('production')}});
const files=new Map(compiled.outputFiles.map(f=>['/'+basename(f.path),f.contents]));
const mime={'.js':'text/javascript','.css':'text/css','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>');
 if(/^\/fonts\/[\w.-]+\.woff2$/.test(path)){try{return res.writeHead(200,{'content-type':mime[extname(path)]}).end(await readFile(fileURLToPath(new URL('../public'+path,import.meta.url))))}catch{return res.writeHead(404).end()}}
 const data=files.get(path);if(data)return res.writeHead(200,{'content-type':mime[extname(path)]||'application/octet-stream'}).end(data);return res.writeHead(404).end();
});
let browser;
try {
 await new Promise(r=>server.listen(0,'127.0.0.1',r)); const url='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}:{});
 for(const [width,height] of [[320,568],[390,844]]) {
  const ctx=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'});
  await ctx.route('**/*',r=>r.request().url().startsWith(url+'/')?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(10000);
  const button=name=>p.getByRole('button',{name,exact:true});
  await p.goto(url);await p.getByRole('heading',{name:'합성 선수'}).waitFor();
  await button('진행').click();await p.waitForFunction(()=>window.fixture.held);
  await p.evaluate(()=>location.hash='#/play/'+window.fixture.saveId+'/S20');
  await p.locator('[data-screen=S20]').waitFor();
  // Allow React effects to complete while the synthetic write is held.
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const before=await p.evaluate(()=>({reads:window.fixture.reads,backups:window.fixture.backups}));
  const pendingText=await p.locator('[data-screen=S20]').innerText();
  await p.screenshot({path:join(out,'pending-'+width+'.png')});
  await p.evaluate(()=>window.fixture.release());
  await p.locator('[data-screen=S20][data-state=ready]').waitFor();
  await button('게임 백업 만들기').waitFor();await p.waitForFunction(()=>!document.querySelector('[data-screen=S20] button.primary').disabled);
  const version=await p.locator('[aria-label="선택한 게임"] dl div:first-child dd').innerText();
  const legacy=p.getByRole('listitem').filter({hasText:'보존된_대용량_합성백업_매우긴파일명.json'});
  assert.equal(await legacy.getByRole('button').isDisabled(),true);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  await p.screenshot({path:join(out,'mixed-'+width+'.png'),fullPage:true});
  await button('복원 미리보기 2').focus();await p.keyboard.press('Enter');
  const confirmation=p.getByRole('region',{name:'복원 확인'});
  await confirmation.waitFor();
  assert.equal(await confirmation.evaluate(e=>e===document.activeElement),true);
  await button('새 저장 슬롯에 복원').focus();await p.keyboard.press('Enter');
  const receipt=p.getByRole('region',{name:'복원 완료'});
  await receipt.waitFor();
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const focused=await receipt.evaluate(e=>e===document.activeElement);
  const rect=await receipt.boundingBox();
  const open=await button('복원한 세이브 열기').boundingBox();
  await p.screenshot({path:join(out,'receipt-'+width+'.png')});
  console.log(JSON.stringify({width,before,version,pendingText,focused,receiptTop:rect.y,openTop:open.y,openBottom:open.y+open.height,scrollWidth:await p.evaluate(()=>document.documentElement.scrollWidth)}));
  if(!process.env.BASELINE) {
   assert.deepEqual(before,{reads:0,backups:0});
   assert.match(pendingText,/이전 진행 요청을 처리 중/);
   assert.equal(version,'2');
   assert.equal(focused,true);
   assert.ok(open.y>=0&&open.y+open.height<=height);
  }
  await ctx.close();
 }
}finally{await browser?.close();server.close()}
