// Optional browser test; serves the built local demo, never calls an API.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const dist=process.env.CAREER_DIST || fileURLToPath(new URL("../dist/",import.meta.url));
const mime={html:"text/html",js:"text/javascript",css:"text/css",ttf:"font/ttf",svg:"image/svg+xml"};
const server=createServer(async(req,res)=>{
 const p=new URL(req.url,"http://127.0.0.1").pathname.slice(1)||"index.html";
 if(!/^(?:[\w.-]+\/)*[\w.-]+$/.test(p)||p.split("/").includes(".."))return res.writeHead(400).end();
 try {const b=await readFile(join(dist,p));res.writeHead(200,{"Content-Type":mime[p.split(".").pop()]||"application/octet-stream","Cache-Control":"no-store"}).end(b);}catch{res.writeHead(404).end()}
});
const browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:["--no-sandbox","--disable-dev-shm-usage"]}:{});
try {
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const url="http://127.0.0.1:"+server.address().port;
 const failures=[];
 for(const width of [320,1440]){
  const context=await browser.newContext({viewport:{width,height:width===320?568:900},reducedMotion:"reduce"});
  await context.route("**/*",route=>route.request().url().startsWith(url+"/")?route.continue():route.abort());
  const page=await context.newPage();
  await page.goto(url);
  const open=page.getByRole("button",{name:"새 커리어"});
  const next=page.getByRole("button",{name:"다음"});
  const name=page.getByLabel("이름",{exact:true});
  async function focusIs(target,issue){
   await target.waitFor();
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const matches=await target.evaluate(el=>document.activeElement===el);
   if(!matches) failures.push(width+" "+issue);
   return matches;
  }
  const goNext=async()=>{await next.focus();await page.keyboard.press("Enter");};
  const select=async locator=>{await locator.focus();await page.keyboard.press("Space");};
  await open.focus();await page.keyboard.press("Enter");
  await focusIs(name,"new career should focus name");
  await goNext();
  await page.locator("#name-error[role='alert']").waitFor();
  await focusIs(name,"invalid name should return focus to name");
  await name.fill("첫시즌 선수");await name.press("Enter");
  const kind=page.getByRole("group",{name:"타자 또는 투수"});
  const kindFocused=await focusIs(kind,"next step should focus kind group");
  await goNext();
  await page.locator("#kind-error[role='alert']").waitFor();
  const kindErrorFocused=await focusIs(kind,"invalid kind should return focus to kind group");
  await page.getByRole("button",{name:"뒤로",exact:true}).focus();
  await page.keyboard.press("Enter");
  await focusIs(name,"Back should return focus to the previous input");
  assert.equal(await name.inputValue(),"첫시즌 선수");
  await name.press("Enter");
  await focusIs(kind,"returning to the next step should restore group focus again");
  const hitter=page.getByRole("radio",{name:"타자",exact:true});
  if(kindFocused&&kindErrorFocused){
   await page.keyboard.press("Tab");
   assert.equal(await hitter.evaluate(el=>el===document.activeElement),true,"Tab reaches first radio from group focus");
  }
  await select(hitter);await goNext();
  const position=page.getByRole("group",{name:"포지션",exact:true});
  await focusIs(position,"position group should receive step focus");
  await select(position.getByRole("radio").first());await goNext();
  const throws=page.getByRole("group",{name:"던지는 손"});
  const bats=page.getByRole("group",{name:"치는 쪽"});
  await focusIs(throws,"hands step should focus its first group");
  await select(throws.getByRole("radio").first());await goNext();
  await page.locator("#bats-error[role='alert']").waitFor();
  await focusIs(bats,"invalid second group should receive focus instead of first valid group");
  await select(bats.getByRole("radio").first());await goNext();
  const types=page.getByRole("group",{name:"유형",exact:true});
  await focusIs(types,"type group should receive step focus");
  await select(types.getByRole("radio").first());await goNext();
  const training=page.getByRole("group",{name:/집중 육성/});
  await focusIs(training,"focus training group should receive step focus");
  for(let c=0;c<10;c++){
   const check=training.locator('input[type="checkbox"]:not(:checked):not(:disabled)').first();
   if(!(await check.count())) break;
   await select(check);
  }
  await goNext();
  const confirmation=page.getByRole("region",{name:"생성 확인"});
  await focusIs(confirmation,"confirmation details should receive step focus");
  const create=page.getByRole("button",{name:"이 선수로 시작"});
  await create.focus();await page.keyboard.press("Enter");
  await page.getByRole("heading",{name:"첫시즌 선수"}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  console.log(width,"full keyboard wizard (name, group validation, player creation) completed");
  await context.close();
 }
 assert.deepEqual(failures,[],"first and next step and validation focus targets");
}finally{await browser.close();server.close()}
