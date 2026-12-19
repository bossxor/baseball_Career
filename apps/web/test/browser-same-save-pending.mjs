// Optional local browser test. The injected API is an in-memory fixture only.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const source = process.env.CAREER_BROWSER_SOURCE || fileURLToPath(new URL("../src/", import.meta.url));
const entry = `
import {createRoot} from 'react-dom/client';
import {App} from './App.js';
import {createFixtureApi} from './fixtures.js';
const api=createFixtureApi();
(async()=>{
 const common={kind:'HITTER',position:'1B',throws:'R',bats:'R',pitchForm:null,archetype:'demo',focus:[]};
 const {saveId:A}=await api.create({...common,commandId:'local-fixture-a',name:'합성 선수 알파'});
 const {saveId:B}=await api.create({...common,commandId:'local-fixture-b',name:'합성 선수 베타'});
 const {career,act,choose}=api;
 let onlyNext=null;
 window.routeFixture={A,B,completed:0,arm: value=>{onlyNext=value},release:null,heldType:null};
 async function deferred(type,work) {
  if(onlyNext!==type) return work();
  onlyNext=null;
  await new Promise(resolve=>{window.routeFixture.heldType=type;window.routeFixture.release=resolve});
  window.routeFixture.release=null;window.routeFixture.heldType=null;
  try{return await work();}finally{window.routeFixture.completed++;}
 }
 api.career=id=>id===A ? deferred('get',()=>career(id)) : career(id);
 api.act=(...args)=>onlyNext==='reject'
  ? deferred('reject',async()=>{throw new Error('fixture rejected late')})
  : deferred('act',()=>act(...args));
 api.choose=(...args)=>onlyNext==='choose'
  ? deferred('choose',async()=>({next:{kind:'home'}})) : choose(...args);
 location.hash='#/career/'+A;
 createRoot(document.getElementById('root')).render(<App api={api}/>);
})();
`;
const compiled = await build({stdin:{contents:entry,loader:"tsx",resolveDir:source},bundle:true,write:false,jsx:"automatic",define:{"process.env.NODE_ENV":JSON.stringify("production")}});
const server=createServer((req,res)=>{
  if(req.url==="/fixture.js") return res.writeHead(200,{"content-type":"text/javascript"}).end(compiled.outputFiles[0].text);
  if(req.url==="/") return res.writeHead(200,{"content-type":"text/html"}).end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script src="/fixture.js"></script>');
  res.writeHead(404).end();
});
const browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:["--no-sandbox","--disable-dev-shm-usage"]}:{});
try {
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const url="http://127.0.0.1:"+server.address().port;
 for(const width of [320,1440]){
  const context=await browser.newContext({viewport:{width,height:width===320?568:900},reducedMotion:"reduce"});
  await context.route("**/*",route=>route.request().url().startsWith(url+"/")?route.continue():route.abort());
  const p=await context.newPage();
  await p.goto(url);
  const a=p.getByRole("heading",{name:"합성 선수 알파"}), b=p.getByRole("heading",{name:"합성 선수 베타"});
  const advance=p.getByRole("button",{name:"진행",exact:true});
  const week=p.locator('input[name="progress-mode"][value="ONE_WEEK"]');
  const stage=p.locator('[aria-label="선수"] .muted');
  const go=id=>p.evaluate(id=>{location.hash="#/career/"+window.routeFixture[id];},id);
  await a.waitFor();await week.check();
  await p.evaluate(()=>window.routeFixture.arm("act"));
  await advance.click();
  await p.waitForFunction(()=>window.routeFixture.heldType==="act");
  await go("B");await b.waitFor();
  assert.equal(await advance.isEnabled(),true,"different save must remain independently usable");
  await week.check();await advance.click();
  await p.locator('[aria-label="선수"]').getByText(/2주차/).waitFor();
  assert.equal(await advance.isEnabled(),true);
  await go("A");await a.waitFor();
  assert.match(await stage.textContent(),/1주차/);
  assert.equal(await advance.isEnabled(),false,"returning to A must not allow a duplicate pending command");
  await p.evaluate(()=>{window.routeFixture.arm("get");window.routeFixture.release();});
  await p.waitForFunction(()=>window.routeFixture.heldType==="get");
  assert.equal(await advance.isEnabled(),false,"readback in progress must still block duplicate advance");
  await p.evaluate(()=>window.routeFixture.release());
  await p.locator('[aria-label="선수"]').getByText(/2주차/).waitFor();
  assert.equal(await advance.isEnabled(),true,"actions re-enable after authoritative readback");
  await week.check();await advance.click();
  await p.locator('[aria-label="선수"]').getByText(/3주차/).waitFor();
  await go("B");await b.waitFor();
  assert.match(await stage.textContent(),/2주차/);
  console.log("PASS",width,"same-save pending guard/readback/retry; independent B remains week 2");
  await context.close();
 }
}finally{await browser.close();server.close()}
