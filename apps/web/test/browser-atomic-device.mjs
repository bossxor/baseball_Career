// Optional integration test: npm run build --workspace @playball/web, then run with Playwright + Chromium.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assets = fileURLToPath(new URL('../dist/assets/',import.meta.url));
const workerFile = (await readdir(assets)).find(name=>/^local-game\.worker-.*\.js$/.test(name));
assert.ok(workerFile,'build local-game.worker first');
const server = createServer(async(req,res)=>{
  if(req.url==='/') return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>Device save validation</title>');
  const file = basename(new URL(req.url,'http://localhost').pathname);
  if(!/^[a-zA-Z0-9_.-]+\.js$/.test(file)) return res.writeHead(404).end();
  try{const content=await readFile(join(assets,file));res.writeHead(200,{'content-type':'application/javascript'}).end(content);}
  catch {res.writeHead(404).end();}
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
let browser;
try {
  browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}: {});
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port);
  const result = await page.evaluate(async workerFile=>{
    let worker;
    const boot = () => { worker?.terminate(); worker = new Worker('/'+workerFile,{type:'module'}); };
    boot(); let id=0;
    const ask = (path,method='GET',body) => new Promise((resolve,reject)=>{
      const key=++id;
      const on=e=>{if(e.data.id===key){worker.removeEventListener('message',on);resolve(e.data.reply);}};
      worker.addEventListener('message',on); worker.onerror=reject;
      worker.postMessage({id:key,path,method,body:JSON.stringify(body)});
    });
    const create=(creationId,mode,payload)=>ask('/api/game-creations','POST',{creationId,mode,creationSchemaVersion:2,rulesVersion:'1.0.0',payload});
    const school={name:'기기선수',kind:'HITTER',position:'CF',throws:'R',bats:'L',pitchForm:null,archetype:'BALANCED',focus:['CONTACT','POWER','DISCIPLINE','RUNNING'],difficulty:'GROWTH',schoolId:'H02',seasonYear:2027};
    const invalid=await create('device-career','CAREER',{...school,focus:[]});
    const first=await create('device-career','CAREER',school);
    const club=await create('device-club','CLUB',{clubId:'LG'});
    const badMode=await ask('/api/saves/'+first[1].saveId+'/commands','POST',{commandId:'m',expectedRevision:1,type:'CLUB_CREATE',payload:{worldKey:'kbo',seed:'local',difficulty:'REALISTIC',clubId:'HH'}});
    const reversed=await ask('/api/saves/'+club[1].saveId+'/commands','POST',{commandId:'m',expectedRevision:1,type:'UI_SEED',payload:{}});
    boot(); // New worker; only committed IndexedDB data survives.
    const replay=await create('device-career','CAREER',Object.fromEntries(Object.entries(school).reverse()));
    const conflict=await create('device-career','CAREER',{...school,name:'다른선수'});
    const recovered=await ask('/api/game-creations/device-career');
    const home=await ask('/api/saves');
    worker.terminate();
    return {invalid,first,club,badMode,reversed,replay,conflict,recovered,home};
  },workerFile);
  assert.equal(result.invalid[0],400);
  assert.equal(result.first[0],200); assert.equal(result.first[1].initialized,true); assert.equal(result.first[1].revision,'1');
  assert.equal(result.club[1].initialized,true);
  assert.deepEqual(result.badMode,[400,{code:'CLUB_SAVE_REQUIRED'}]); assert.deepEqual(result.reversed,[400,{code:'CAREER_SAVE_REQUIRED'}]);
  assert.deepEqual(result.replay,result.first); assert.deepEqual(result.recovered,result.first);
  assert.deepEqual(result.conflict,[409,{code:'CREATION_ID_REUSED'}]);
  assert.deepEqual(result.home[1].items.map(x=>[x.mode,x.revision]).sort(),[['CAREER','1'],['CLUB','1']]);
  console.log('PASS browser device worker: atomic school/club setup, conflicting inputs, both mode boundaries, restart receipt, exact two saves');
} finally { await browser?.close(); await new Promise(resolve=>server.close(resolve)); }
