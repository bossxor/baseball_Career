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
 const {saveId}=await api.createClub({clubId:'LG',commandId:'create'});
 await api.clubCommand(saveId,'start','CLUB_START',{});
 const send=api.clubCommand.bind(api), ids=[];
 window.calls=ids;
 api.clubCommand=async(...args)=>{
   ids.push(args[1]);
   const result=await send(...args);
   if(ids.length===1) throw new Error('fixture lost acknowledgement');
   return result;
 };
 location.hash='#/club/'+saveId+'/S13';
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
  const advance=p.getByRole("button",{name:"1일 진행",exact:true});
  await advance.focus();
  await p.keyboard.press("Enter");
  await p.waitForFunction(()=>document.querySelector("main")?.dataset.state==="error");
  await p.getByRole("alert").getByText(/작업 결과를 확인하지 못했습니다/).waitFor();
  assert.equal(await advance.evaluate(el=>el===document.activeElement),true,"retry restores keyboard focus");
  await p.keyboard.press("Enter");
  await p.waitForFunction(()=>window.calls.length===2 && document.querySelector("main")?.dataset.state==="ready");
  const [first,retry]=await p.evaluate(()=>window.calls);
  assert.equal(retry,first,"lost response must retry the same command");
  await advance.focus();
  await p.keyboard.press("Enter");
  await p.waitForFunction(()=>window.calls.length===3 && document.querySelector("main")?.dataset.state==="ready");
  assert.notEqual(await p.evaluate(()=>window.calls[2]),first,"a deliberate next click must use a fresh command");
  console.log("PASS",width,"club command retries without applying duplicate progress");
  await context.close();
 }
}finally{await browser.close();server.close()}
