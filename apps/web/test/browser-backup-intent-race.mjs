// Optional real Chromium regression. Synthetic, owner-scoped API fixtures only; no live endpoints.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const source = process.env.CAREER_BROWSER_SOURCE || fileURLToPath(new URL('../src/', import.meta.url));
const entry = `
import {createRoot} from 'react-dom/client';
import {App} from './App.js';
import {createFixtureApi} from './fixtures.js';
const root=createRoot(document.getElementById('root'));
const saveId='same-save-id', date='2027-01-01T00:00:00Z', hash='a'.repeat(64);
const base={saveId,kind:'BACKUP',status:'READY',fileName:'seed.json',contentHash:hash,byteSize:120,createdAt:date,expiresAt:null};
const stores=new Map(), calls=[], pending=new Map(); let arm=null;
function store(owner) {if(!stores.has(owner))stores.set(owner,{backups:new Map(),restores:new Map()});return stores.get(owner);}
function meta(owner){return {...base,fileId:'seed-'+owner};}
const stats=()=>Object.fromEntries([...stores].map(([owner,s])=>[owner,{backups:s.backups.size,restores:s.restores.size}]));
async function mutate(owner,type,id,apply) {
 calls.push({owner,type,id});
 if(arm===owner+':'+type){arm=null;await new Promise(r=>pending.set(owner+':'+type,r));pending.delete(owner+':'+type);}
 const result=apply(); return result;
}
function apiFor(owner){const api=createFixtureApi(), s=store(owner), seed=meta(owner); api.privateFiles={
 async save(id){return {saveId:id,mode:'CAREER',title:'합성 '+owner,revision:'7',updatedAt:date}},
 async backups(){return [seed,...s.backups.values()]},
 async createBackup(_save,id){return mutate(owner,'backup',id,()=>{if(!s.backups.has(id))s.backups.set(id,{...base,fileId:'file-'+id,fileName:'new.json'});return s.backups.get(id)})},
 async previewRestore(id){return {backupId:id,contentHash:hash,sourceSaveId:saveId,sourceRevision:'7',schemaVersion:1,supportedVersions:[1],targetSlotAvailable:true,blockingReasons:[]}},
 async activateRestore(preview,id){return mutate(owner,'restore',id,()=>{if(!s.restores.has(id))s.restores.set(id,{restoreRequestId:id,status:'ACTIVATED',targetSaveId:'restore-'+id,sourceBackupId:preview.backupId});return s.restores.get(id)})}
 };return api;}
window.race={saveId,calls,stats,arm:x=>{arm=x},held:x=>pending.has(x),release:x=>pending.get(x)?.(),logout:()=>root.render(<div>signed out</div>),login:owner=>root.render(<App key={owner} api={apiFor(owner)}/>)};
location.hash='#/play/'+saveId+'/S20';window.race.login('A');
`;
const compiled = await build({stdin:{contents:entry,loader:'tsx',resolveDir:source},bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':JSON.stringify('production')}});
const server=createServer((req,res)=>{
 if(req.url==='/fixture.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(compiled.outputFiles[0].text);
 if(req.url==='/')return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script src="/fixture.js"></script>');
 res.writeHead(404).end();
});
const browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}:{});
try {
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port;
 const context=await browser.newContext({viewport:{width:390,height:844}});
 await context.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.abort());
 const page=await context.newPage();await page.goto(url);
 const toBackup=()=>page.evaluate(()=>{location.hash='#/play/'+window.race.saveId+'/S20'});
 const leave=async()=>{await page.evaluate(()=>{location.hash='#/'});await page.locator('[data-screen="S20"]').waitFor({state:'detached'})};
 const preview=()=>page.getByRole('button',{name:'복원 미리보기 1',exact:true}).click();
 const arm=x=>page.evaluate(x=>window.race.arm(x),x);
 const held=x=>page.waitForFunction(x=>window.race.held(x),x);
 const release=async x=>{await page.evaluate(x=>window.race.release(x),x);await page.waitForFunction(x=>!window.race.held(x),x);};
 const settle=()=>page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));
 await preview();await arm('A:restore');await page.getByRole('button',{name:'새 저장 슬롯에 복원',exact:true}).click();await held('A:restore');
 await leave();await toBackup();await preview();
 const retryRestore=page.getByRole('button',{name:'복원 결과 다시 확인',exact:true});await retryRestore.waitFor();
 await release('A:restore');await settle();await retryRestore.click();await page.getByRole('button',{name:'복원한 세이브 열기'}).waitFor();
 let result=await page.evaluate(()=>({calls:window.race.calls,stats:window.race.stats()}));
 const restoreCalls=result.calls.filter(x=>x.owner==='A'&&x.type==='restore');
 assert.equal(restoreCalls.length,2);assert.equal(restoreCalls[0].id,restoreCalls[1].id);assert.equal(result.stats.A.restores,1);
 // Same sequence for backup: retired success must not clear the displayed retry intent.
 await leave();await toBackup();await arm('A:backup');await page.getByRole('button',{name:'게임 백업 만들기',exact:true}).click();await held('A:backup');
 await leave();await toBackup();const retryBackup=page.getByRole('button',{name:'백업 결과 다시 확인',exact:true});await retryBackup.waitFor();
 await release('A:backup');await settle();await retryBackup.click();await page.getByText('게임 백업이 준비되었습니다: new.json').waitFor();
 result=await page.evaluate(()=>({calls:window.race.calls,stats:window.race.stats()}));
 const backupCalls=result.calls.filter(x=>x.owner==='A'&&x.type==='backup');
 assert.equal(backupCalls.length,2);assert.equal(backupCalls[0].id,backupCalls[1].id);assert.equal(result.stats.A.backups,1);
 // Old account's unresolved intent must not survive a logout/unmount and new login.
 await arm('A:backup');await page.getByRole('button',{name:'게임 백업 만들기',exact:true}).click();await held('A:backup');
 await page.evaluate(()=>window.race.logout());await page.getByText('signed out').waitFor();
 await page.evaluate(()=>window.race.login('B'));await page.getByRole('heading',{name:'합성 B'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'백업 결과 다시 확인',exact:true}).count(),0);
 await page.getByRole('button',{name:'게임 백업 만들기',exact:true}).click();await page.getByText('게임 백업이 준비되었습니다: new.json').waitFor();
 await release('A:backup');await settle();
 result=await page.evaluate(()=>({calls:window.race.calls,stats:window.race.stats()}));
 const lastA=result.calls.filter(x=>x.owner==='A'&&x.type==='backup').at(-1), B=result.calls.filter(x=>x.owner==='B'&&x.type==='backup');
 assert.equal(B.length,1);assert.notEqual(B[0].id,lastA.id);assert.equal(result.stats.B.backups,1);assert.equal(result.stats.A.backups,2);
 assert.equal(await page.getByRole('heading',{name:'합성 A'}).count(),0);
 console.log('PASS: S20 retired restore and backup reuse exact IDs; one slot/file each; logout remount isolates same string save ID');
 await context.close();
}finally{await browser.close();server.close()}
