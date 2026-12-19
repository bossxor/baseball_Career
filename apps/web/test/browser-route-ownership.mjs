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
 window.routeFixture={A,B,completed:0,arm: value=>{onlyNext=value},release:null};
 async function deferred(type,work) {
  if(onlyNext!==type) return work();
  onlyNext=null;
  await new Promise(resolve=>{window.routeFixture.release=resolve});
  window.routeFixture.release=null;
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
  for(const trial of ["get","act","reject","choose"]) {
   await p.goto(url);
   const a=p.getByRole("heading",{name:"합성 선수 알파"}), b=p.getByRole("heading",{name:"합성 선수 베타"});
   await a.waitFor();
   const go = (id, screen) => p.evaluate(([id,screen])=>{location.hash=screen ? "#/play/"+window.routeFixture[id]+"/"+screen : "#/career/"+window.routeFixture[id];},[id,screen]);
   if(trial==="get"){
    await go("B");await b.waitFor();
    await p.evaluate(()=>window.routeFixture.arm("get"));
    await go("A");
   } else if (trial==="choose"){
    await go("A","S21");
    await p.locator('main[data-screen="S21"] input[type="radio"]').first().check();
    await p.evaluate(()=>window.routeFixture.arm("choose"));
    await p.getByRole("button",{name:"확정",exact:true}).click();
   } else {
    await p.evaluate(trial=>window.routeFixture.arm(trial),trial);
    await p.getByRole("button",{name:"진행",exact:true}).click();
   }
   await p.waitForFunction(()=>typeof window.routeFixture.release==="function");
   if(trial==="get") { assert.equal(await a.count(),0); assert.equal(await b.count(),0); }
   await go("B");
   await b.waitFor();
   const readyHash=await p.evaluate(()=>location.hash);
   await p.evaluate(()=>window.routeFixture.release());
   await p.waitForFunction(()=>window.routeFixture.completed===1);
   await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.equal(await p.evaluate(()=>location.hash),readyHash,"late "+trial+" may not navigate");
   assert.equal(await b.count(),1,"late "+trial+" may not blank the visible save");
   assert.equal(await a.count(),0,"late "+trial+" may not show another player");
   assert.equal(await p.locator("main").getAttribute("data-state"),"ready","late "+trial+" may not change active route state");
   assert.ok(await p.getByRole("group",{name:"다음 행동"}).count());
   console.log("PASS",width,trial,"late A response leaves ready B and no navigation");
  }
  await context.close();
 }
}finally{await browser.close();server.close()}
