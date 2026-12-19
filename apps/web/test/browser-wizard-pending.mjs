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
const {create}=api;
window.creationProbe={attempts:[], active:null};
api.create=async request=>{
 window.creationProbe.attempts.push(request);
 await new Promise((resolve,reject)=>{window.creationProbe.active={resolve,reject};});
 return create(request);
};
createRoot(document.getElementById('root')).render(<App api={api}/>);
`;
const compiled = await build({stdin:{contents:entry,loader:"tsx",resolveDir:source},bundle:true,write:false,jsx:"automatic",define:{"process.env.NODE_ENV":JSON.stringify("production")}});
const server=createServer((req,res)=>{
  if(req.url==="/fixture.js") return res.writeHead(200,{"content-type":"text/javascript"}).end(compiled.outputFiles[0].text);
  if(req.url==="/") return res.writeHead(200,{"content-type":"text/html"}).end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script src="/fixture.js"></script>');
  res.writeHead(404).end();
});
const browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:["--no-sandbox","--disable-dev-shm-usage"]}:{});
async function fillDraft(page, name) {
 await page.getByRole("button",{name:"새 커리어"}).click();
 await page.getByLabel("이름",{exact:true}).fill(name);
 const next=page.getByRole("button",{name:"다음"});
 await next.click();
 await page.locator('input[name="kind"]').first().check();await next.click();
 await page.locator('input[name="position"]').first().check();await next.click();
 await page.locator('input[name="throws"]').first().check();await page.locator('input[name="bats"]').first().check();await next.click();
 await page.locator('input[name="archetype"]').first().check();await next.click();
 for(let i=0;i<10;i++){
  const choice=page.locator('input[name="focus"]:not(:checked):not(:disabled)').first();
  if(!await choice.count())break;
  await choice.check();
 }
 await next.click();
}
try {
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const url="http://127.0.0.1:"+server.address().port;
 for(const width of [320,1440]){
  const context=await browser.newContext({viewport:{width,height:width===320?568:900},reducedMotion:"reduce"});
  await context.route("**/*",route=>route.request().url().startsWith(url+"/")?route.continue():route.abort());
  const page=await context.newPage();
  await page.goto(url);
  await fillDraft(page,"첫 진행 선수");
  const create=page.getByRole("button",{name:"이 선수로 시작"}), back=page.getByRole("button",{name:"뒤로",exact:true});
  const confirmation=page.getByRole("region",{name:"생성 확인"});
  const draft=await confirmation.textContent();
  await create.focus();await page.keyboard.press("Enter");
  await page.waitForFunction(()=>window.creationProbe.attempts.length===1);
  assert.equal(await back.isEnabled(),false,"wizard Back may not edit the already submitted draft");
  assert.equal(await create.isEnabled(),false);
  await page.getByRole("status").getByText(/처리 중입니다/).waitFor();
  assert.equal(await confirmation.evaluate(el=>el===document.activeElement),true,"confirmation retains a focus target while buttons are disabled");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(()=>window.creationProbe.attempts.length),1,"Enter during pending cannot create again");
  assert.equal(await confirmation.textContent(),draft);
  const original=await page.evaluate(()=>window.creationProbe.attempts[0]);
  await page.evaluate(()=>window.creationProbe.active.reject(new Error("local fixture error")));
  await page.getByRole("alert").getByText(/입력은 유지합니다/).waitFor();
  assert.equal(await back.isEnabled(),true);
  assert.equal(await confirmation.textContent(),draft);
  assert.equal(await create.evaluate(el=>el===document.activeElement),true,"a failed submission returns keyboard focus to Retry");
  await back.focus();await page.keyboard.press("Enter");
  const fields=page.getByRole("group",{name:/집중 육성/});
  assert.deepEqual(await fields.locator('input[name="focus"]:checked').evaluateAll(xs=>xs.map(x=>x.value)),original.focus);
  await page.getByRole("button",{name:"다음"}).focus();await page.keyboard.press("Enter");
  assert.equal(await confirmation.textContent(),draft);
  await create.focus();await page.keyboard.press("Enter");
  await page.waitForFunction(()=>window.creationProbe.attempts.length===2);
  assert.deepEqual(await page.evaluate(()=>window.creationProbe.attempts[1]),original,"retry keeps the exact retained draft and intent");
  await page.evaluate(()=>window.creationProbe.active.resolve());
  await page.getByRole("heading",{name:"첫 진행 선수"}).waitFor();

  await page.getByRole("button",{name:"뒤로",exact:true}).click();
  await fillDraft(page,"나중 선택 선수");
  await create.click();
  await page.waitForFunction(()=>window.creationProbe.attempts.length===3);
  await page.goBack();
  await page.getByRole("button",{name:"새 커리어"}).waitFor();
  const homeHash=await page.evaluate(()=>location.hash);
  await page.evaluate(()=>window.creationProbe.active.resolve());
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(()=>location.hash),homeHash,"late creation must not redirect from Home");
  assert.equal(await page.getByRole("heading",{name:"나중 선택 선수"}).count(),0);
  console.log("PASS",width,"visible pending and Back guard, exact retry draft, browser history stays free, late result does not navigate");
  await context.close();
 }
}finally{await browser.close();server.close()}
