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
try{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const url="http://127.0.0.1:"+server.address().port;
 for(const width of [320,1440]){
  const context=await browser.newContext({viewport:{width,height:width===320?568:900},reducedMotion:"reduce"});
  await context.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():r.abort());
  const p=await context.newPage();
  const pageErrors=[];
  p.on("pageerror",error=>pageErrors.push(error.message));
  await p.goto(url+"/#/career/%ZZ");
  await p.getByRole("button",{name:"새 커리어"}).waitFor();
  await p.getByRole("button",{name:"새 커리어"}).focus();
  await p.keyboard.press("Enter");
  const player=p.getByLabel("이름",{exact:true});await player.waitFor();
  await player.fill("첫시즌 선수");
  await player.press("Enter");
  const next=p.getByRole("button",{name:"다음"});
  await p.locator('input[name="kind"]').first().check();
  await next.click();
  await p.locator('input[name="position"]').first().check();
  await next.click();
  await p.locator('input[name="throws"]').first().check();
  await p.locator('input[name="bats"]').first().check();
  await next.click();
  await p.locator('input[name="archetype"]').first().check();
  await next.click();
  let counter=0;
  while(await p.locator('input[name="focus"]:not(:checked):not(:disabled)').count()){
    await p.locator('input[name="focus"]:not(:checked):not(:disabled)').first().check();
    if(++counter>10)throw Error("focus fixture exceeded limit");
  }
  await next.click();
  await p.getByRole("button",{name:"이 선수로 시작"}).click();
  await p.getByRole("heading",{name:"첫시즌 선수"}).waitFor();
  const success=p.url();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  await p.evaluate(()=>location.hash="#/career/expired-local-bookmark");
  await p.locator('main[data-screen="S03"][data-state="error"]').waitFor();
  const stale=await p.getByRole("heading",{name:"첫시즌 선수"}).count();
  const actions=await p.getByRole("group",{name:"다음 행동"}).getByRole("button").count();
  assert.equal(stale,0,"missing career may not display a different athlete");
  assert.equal(actions,0,"missing career may not leave stale actions");
  await p.evaluate(hash=>location.hash=hash,new URL(success).hash);
  await p.getByRole("heading",{name:"첫시즌 선수"}).waitFor();
  // S21 is an account settings notice, not a save decision.
  await p.getByRole("button",{name:"설정",exact:true}).click();
  await p.getByRole("region",{name:"설정 안내"}).waitFor();
  assert.equal(await p.locator('main[data-screen="S21"] input[type="radio"]').count(),0);
  assert.equal(await p.getByText(/계정 관리 메뉴/).count(),0,"demo has no authenticated toolbar");
  await p.getByRole("button",{name:"홈으로 돌아가기"}).click();
  await p.getByRole("button",{name:"이어하기",exact:true}).click();
  await p.getByRole("heading",{name:"첫시즌 선수"}).waitFor();
  // S22 remains an available real fixture decision; preserve the stale-route test.
  await p.getByRole("button",{name:"유형 변경",exact:true}).click();
  await p.locator('main[data-screen="S22"] input[type="radio"]').first().waitFor();
  const decisionHash=await p.evaluate(()=>location.hash);
  await p.evaluate(()=>location.hash="#/play/expired-local-bookmark/S22");
  await p.locator('main[data-screen="S22"][data-state="error"]').waitFor();
  assert.equal(await p.locator('main[data-screen="S22"] input[type="radio"]').count(),0,"missing decision may not leave previous options");
  await p.evaluate(hash=>location.hash=hash,decisionHash);
  await p.locator('main[data-screen="S22"] input[type="radio"]').first().waitFor();
  await p.evaluate(hash=>location.hash=hash,new URL(success).hash);
  await p.getByRole("heading",{name:"첫시즌 선수"}).waitFor();
  await p.getByRole("button",{name:"뒤로"}).click();
  await p.getByRole("button",{name:"새 구단"}).click();
  await p.locator('nav[aria-label="구단"] button').first().click();
  await p.locator('ul[aria-label="내용"]').waitFor();
  const beforeClub=await p.locator('ul[aria-label="내용"]').innerText();
  const clubHash=await p.evaluate(()=>location.hash);
  await p.evaluate(()=>location.hash="#/club/expired-club-bookmark/S13");
  await p.locator('main[data-state="error"]').waitFor();
  assert.equal(await p.locator('ul[aria-label="내용"]').count(),0,"missing club may not display another club");
  await p.getByRole("alert").getByText("구단 화면을 불러오지 못했습니다.").waitFor();
  await p.getByRole("button",{name:"다시 시도"}).click();
  await p.locator('main[data-state="error"]').waitFor();
  assert.equal(await p.locator('ul[aria-label="내용"]').count(),0);
  await p.evaluate(hash=>location.hash=hash,clubHash);
  assert.equal(await p.locator('ul[aria-label="내용"]').innerText(),beforeClub);
  for (const malformed of ["#/career/%ZZ", "#/play/%ZZ/S22", "#/club/%ZZ/S13"]) {
   await p.evaluate(hash=>location.hash=hash,malformed);
   await p.getByRole("button",{name:"새 커리어"}).waitFor();
   assert.equal(await p.getByRole("heading",{name:"첫시즌 선수"}).count(),0);
   assert.equal(await p.locator('ul[aria-label="내용"]').count(),0);
   await p.evaluate(hash=>location.hash=hash,clubHash);
   assert.equal(await p.locator('ul[aria-label="내용"]').innerText(),beforeClub);
  }
  assert.deepEqual(pageErrors,[]);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  console.log("PASS",width,"missing or malformed routes never show stale data/actions; valid bookmark retains same local save");
  await context.close();
 }
}finally{await browser.close();server.close()}
