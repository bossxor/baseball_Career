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
  const failReadback = process.env.INJECT_ROSTER_READBACK === '1';
  for(const width of failReadback ? [390] : [320,390,1440]){
    const context=await browser.newContext({viewport:{width,height:850},reducedMotion:'reduce'});
    try {
      // Optional fault injection: the real worker commits to IndexedDB as usual; lose only the first
      // S14 response after a roster command. The next click must replay the original receipt.
      if (failReadback) await context.addInitScript(() => {
        const state = window.clubReadbackProof = { seen:[], failed:false };
        window.Worker = class extends Worker {
          constructor(...args) {
            super(...args);
            this.addEventListener('message', event => {
              if (!this.dropId || this.dropId !== event.data.id) return;
              this.dropId = null; state.failed = true;
              event.stopImmediatePropagation();
              this.dispatchEvent(new MessageEvent('message',{data:{id:event.data.id,reply:[503,{code:'READBACK_UNAVAILABLE'}]}}));
            });
          }
          postMessage(request,...rest) {
            const body=request.body && JSON.parse(request.body);
            if (request.method==='POST' && body?.type==='CLUB_FIRST_TEAM') state.seen.push(body);
            if (!state.failed && state.seen.length && request.path.endsWith('/screens/S14')) this.dropId=request.id;
            super.postMessage(request,...rest);
          }
        };
      });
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
      await page.getByRole('button',{name:'선수단',exact:true}).click();
      const links=page.locator('a[data-player-key]');
      await links.first().waitFor();
      assert.equal(await links.count(),50);
      await page.addStyleTag({content:':root {font-size:200% !important}'});
      const fits = ()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
      assert.equal(await fits(),true);
      await page.getByRole('button',{name:'2군',exact:true}).click();
      assert.ok(await links.count()>0 && await links.count()<50);
      const row=links.last(), href=await row.getAttribute('href');
      const name=(await row.locator('span').nth(1).textContent()).split(' · ')[0];
      const search=page.getByRole('searchbox',{name:'선수 검색'});
      await search.fill(name);
      const player=page.getByRole('link').filter({hasText:name}).last();
      await player.focus();await page.keyboard.press('Enter');
      await page.getByText('계약',{exact:true}).waitFor();
      assert.equal(new URL(page.url()).hash,href);
      assert.ok((await page.locator('.club-board dd').first().textContent()).startsWith(name+' · '));
      assert.equal(await fits(),true);
      await page.getByRole('button',{name:'선수단으로'}).click();
      await links.first().waitFor();assert.equal(await search.inputValue(),name);
      assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('href')),href);
      await page.keyboard.press('Enter'); await page.getByText('계약',{exact:true}).waitFor();
      await page.reload(); await page.getByText('계약',{exact:true}).waitFor();
      assert.ok((await page.locator('.club-board dd').first().textContent()).startsWith(name+' · '));
      await page.goto(origin+href.substring(0,href.lastIndexOf('/')+1)+'removed');
      await page.getByRole('alert').waitFor();assert.equal(await page.getByText('계약',{exact:true}).count(),0);
      await page.getByRole('button',{name:'선수단으로'}).click();
      await links.first().waitFor();await search.fill('missing-player');
      await page.getByText('조건에 맞는 선수가 없습니다.').waitFor();
      await page.getByRole('button',{name:'검색 조건 지우기'}).click();
      assert.equal(await links.count(),50);
      await page.getByText('1·2군 승강',{exact:true}).click();
      const down = page.getByRole('combobox',{name:'2군으로 내릴 선수'});
      const up = page.getByRole('combobox',{name:'1군으로 올릴 선수'});
      assert.ok(await up.isDisabled());
      await down.selectOption({index:1});await up.selectOption({index:1});
      const downKey=await down.inputValue(), upKey=await up.inputValue();
      assert.equal(await fits(),true);
      await page.getByRole('button',{name:'변경 취소'}).click();
      assert.equal(await down.inputValue(),'');
      const tierOf=key=>page.locator('a[data-player-key]').evaluateAll((els,k)=>els.find(e=>e.dataset.playerKey===k)?.firstElementChild?.textContent,key);
      assert.equal(await tierOf(downKey),'1군');assert.equal(await tierOf(upKey),'2군');
      await down.selectOption(downKey);await up.selectOption(upKey);
      await page.getByRole('button',{name:'승강 확정'}).focus();await page.keyboard.press('Enter');
      if (failReadback) {
        await page.getByRole('alert').waitFor();
        await page.getByRole('button',{name:'승강 확정'}).click();
      }
      await page.getByText(/승강을 저장했습니다/).waitFor();
      if (failReadback) {
        const proof=await page.evaluate(()=>window.clubReadbackProof);
        assert.equal(proof.failed,true);assert.equal(proof.seen.length,2);
        assert.deepEqual(proof.seen[0],proof.seen[1]);
      }
      assert.equal(await down.inputValue(),'');
      assert.equal(await tierOf(downKey),'2군');assert.equal(await tierOf(upKey),'1군');
      await page.reload();await links.first().waitFor();
      assert.equal(await tierOf(downKey),'2군');assert.equal(await tierOf(upKey),'1군');
      assert.equal(await page.locator('a[data-player-key]').filter({has:page.getByText('1군',{exact:true})}).count(),28);
      assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
      console.log('PASS',width,failReadback ? '503 readback; identical write replay' : 'normal','200% roster, filters, keyboard identity/return, persisted reload, missing-player recovery, cancel/confirm promotion, reload and 28-player roster');
    } finally { await context.close(); }
  }
} finally {if(browser) await browser.close();server.close();}
