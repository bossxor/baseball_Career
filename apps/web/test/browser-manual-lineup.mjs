// Optional: build apps/web first, then run with Playwright and Chromium available.
// Starts a loopback server for the actual web build. Uses only fresh IndexedDB saves.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';
const { chromium }=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist = resolve(process.env.CAREER_DIST || fileURLToPath(new URL('../dist/', import.meta.url)));
const mime={html:'text/html',js:'text/javascript',css:'text/css',woff2:'font/woff2',webp:'image/webp',svg:'image/svg+xml'};
const server=createServer(async(req,res)=>{
  const path = new URL(req.url,'http://127.0.0.1').pathname;
  const file=resolve(dist,'.'+(path==='/'?'/index.html':path));
  if (!file.startsWith(dist+sep)) return res.writeHead(404).end();
  try { res.writeHead(200,{'content-type':mime[file.split('.').at(-1)]??'application/octet-stream','cache-control':'no-store'}).end(await readFile(file)); }
  catch { res.end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}: {});
  for(const width of [320,390,1440]){
    const context=await browser.newContext({viewport:{width,height:850},reducedMotion:'reduce'});
    try {
      const blocked=[];
      await context.route('**/*',route=>{
        if (route.request().url().startsWith(origin+'/')) return route.continue();
        blocked.push(route.request().url());return route.abort();
      });
      const page=await context.newPage(), errors=[];
      page.on('pageerror', err=>errors.push(err.message));
      await page.goto(origin);
      await page.getByRole('button',{name:'새 구단',exact:true}).click();
      await page.getByRole('button',{name:'롯데 자이언츠',exact:true}).click();
      await page.getByRole('button',{name:'라인업',exact:true}).click();
      const toggle=page.getByText('타순·수비·선발 직접 편집',{exact:true});
      await toggle.click();
      await page.addStyleTag({content:':root {font-size:200% !important}'});
      const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
      const box=label=>page.getByRole('combobox',{name:label,exact:true});
      const dh=box('지명타자 선수'), catcher=box('포수 선수'), starter=box('선발투수'),order=box('포수 타순');
      const options=select=>select.locator('option').evaluateAll(rows=>rows.filter(r=>r.value&&!r.disabled).map(r=>r.value));
      const original=await dh.inputValue(),oldOrder=await order.inputValue(),oldStarter=await starter.inputValue();
      await dh.selectOption(await catcher.inputValue());
      const apply=page.getByRole('button',{name:'라인업 적용',exact:true});
      assert.equal(await apply.isDisabled(),true);
      assert.ok(await page.getByText('같은 선수가 두 자리에 있습니다.',{exact:true}).count()>=2);
      await page.getByRole('button',{name:'편집 취소',exact:true}).click();
      assert.equal(await dh.inputValue(),original);
      assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'타순·수비·선발 직접 편집');
      const selected=await page.locator('.lineup-row label:nth-child(2) select').evaluateAll(selects=>selects.map(s=>s.value));
      const replacement=(await options(dh)).find(k=>!selected.includes(k));
      assert.ok(replacement);await dh.selectOption(replacement);
      const nextOrder=String((Number(oldOrder)+1)%9);await order.focus();await order.selectOption(nextOrder);
      assert.ok(await order.evaluate(el=>el===document.activeElement));
      const nextStarter=(await options(starter)).find(k=>k!==oldStarter);assert.ok(nextStarter);await starter.selectOption(nextStarter);
      assert.equal(await fits(),true);assert.equal(await apply.isDisabled(),false);
      await apply.focus();await page.keyboard.press('Enter');
      await page.getByText('라인업을 저장했습니다.',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'라인업을 저장했습니다.');
      assert.equal(await dh.inputValue(),replacement);assert.equal(await order.inputValue(),nextOrder);assert.equal(await starter.inputValue(),nextStarter);
      await page.reload();await toggle.click();
      assert.equal(await dh.inputValue(),replacement);assert.equal(await order.inputValue(),nextOrder);assert.equal(await starter.inputValue(),nextStarter);
      assert.equal(await apply.isDisabled(),true);assert.equal(await fits(),true);
      assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
      console.log('PASS',width,'200% real device S15 invalid duplicate, cancel, reserve DH, batting order, starting pitcher, keyboard commit, persisted reload');
    } finally { await context.close(); }
  }
} finally {if(browser) await browser.close();server.close();}
