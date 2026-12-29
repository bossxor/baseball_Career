// Optional screenshot/keyboard smoke against the built local demo. No live API is used.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist = process.env.CAREER_DIST || fileURLToPath(new URL('../dist/', import.meta.url));
const out = process.env.OUT_DIR || await mkdtemp(join(tmpdir(),'playball-home-first-run-'));
const baseline = process.env.FIRST_RUN_BASELINE === '1';
const mime = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.webp':'image/webp','.svg':'image/svg+xml','.txt':'text/plain' };
const server = createServer(async (req,res) => {
  const p = new URL(req.url,'http://127.0.0.1').pathname.slice(1)||'index.html';
  if(!/^(?:[\w.-]+\/)*[\w.-]+$/.test(p)||p.split('/').includes('..'))return res.writeHead(400).end();
  try{const bytes=await readFile(join(dist,p));return res.writeHead(200,{'content-type':mime[extname(p)]||'application/octet-stream'}).end(bytes)}catch{return res.writeHead(404).end()}
});
await mkdir(out,{recursive:true});
const browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}:{});
const rows=[];
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port;
  for(const [width,height] of [[320,568],[390,844],[1440,900]]){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'});
    await context.route('**/*',r=>r.request().url().startsWith(url+'/')?r.continue():r.abort());
    const page=await context.newPage();
    await page.goto(url);await page.locator('main[data-screen=S01][data-state=ready]').waitFor();
    await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(x=>x.decode()))});
    const start=page.getByRole('button',{name:'새 커리어',exact:true}), club=page.getByRole('button',{name:'새 구단',exact:true});
    const demo=page.getByRole('complementary',{name:'체험 모드 안내'});
    assert.equal(await start.count(),1);assert.equal(await club.count(),1);assert.equal(await start.isEnabled(),true);assert.equal(await club.isEnabled(),true);
    const metrics=async()=>page.evaluate(()=>{
      const find=text=>[...document.querySelectorAll('button')].find(e=>e.textContent?.trim()===text);
      const box=e=>{if(!e)return null;const r=e.getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),bottom:Math.round(r.bottom),disabled:e.disabled??false,primary:e.classList.contains('primary')}};
      return{innerWidth,innerHeight,scrollWidth:document.documentElement.scrollWidth,scrollY,disclaimer:box(document.querySelector('aside')),career:box(find('새 커리어')),club:box(find('새 구단')),resume:box(find('이어하기')),hero:box(document.querySelector('.home-hero'))};
    });
    const first=await metrics();
    assert.equal(first.scrollY,0);assert.equal(first.scrollWidth,width);assert.ok(first.disclaimer?.bottom>0 && first.disclaimer.bottom<=height);assert.equal(await demo.isVisible(),true);
    if(!baseline){
      assert.ok(first.career?.y>=0&&first.career.bottom<=height,`first start fits viewport ${width}x${height}: ${JSON.stringify(first.career)}`);
      assert.ok(first.club?.y>=0&&first.club.bottom<=height,`second start fits viewport ${width}x${height}`);
      assert.ok(first.career.primary);assert.equal(first.club.primary,false);
    }
    await page.screenshot({path:join(out,`first-${width}.png`)});
    await page.keyboard.press('Tab');
    assert.equal(await start.evaluate(el=>document.activeElement===el),true,'career is first keyboard action');
    const keyboardScroll=await page.evaluate(()=>scrollY);
    if(!baseline)assert.ok(keyboardScroll<=1,`first keyboard action must not require scroll (got ${keyboardScroll})`);
    await page.screenshot({path:join(out,`first-focus-${width}.png`)});
    await page.keyboard.press('Enter');await page.locator('main[data-screen=S02]').waitFor();assert.equal(await page.getByLabel('이름',{exact:true}).isVisible(),true);
    await page.getByRole('button',{name:'뒤로',exact:true}).click();await page.locator('main[data-screen=S01][data-state=ready]').waitFor();
    await club.focus();await page.keyboard.press('Enter');await page.locator('main[data-screen=S12]').waitFor();
    await page.getByRole('button',{name:'LG 트윈스',exact:true}).click();await page.locator('main[data-screen=S13][data-state=ready]').waitFor();
    await page.getByRole('button',{name:'뒤로',exact:true}).click();await page.locator('main[data-screen=S01][data-state=ready]').waitFor();
    const resume=page.getByRole('button',{name:'이어하기',exact:true});
    assert.equal(await resume.count(),1);assert.equal(await start.count(),1);assert.equal(await club.count(),1);
    assert.equal(await resume.evaluate(el=>el.classList.contains('primary')),true);assert.equal(await start.evaluate(el=>el.classList.contains('primary')),false);
    await page.evaluate(()=>scrollTo(0,0));
    const saved=await metrics();assert.ok(saved.resume?.primary);assert.equal(saved.scrollWidth,width);
    await page.screenshot({path:join(out,`saved-${width}.png`)});await page.screenshot({path:join(out,`saved-full-${width}.png`),fullPage:true});
    if(!baseline){
      assert.ok(saved.resume.y>=0&&saved.resume.bottom<=height,`returning resume fits viewport ${width}x${height}: ${JSON.stringify(saved.resume)}`);
      await page.keyboard.press('Tab');
      assert.equal(await resume.evaluate(el=>document.activeElement===el),true,'resume is first keyboard action for saved game');
      assert.ok(await page.evaluate(()=>scrollY)<=1,'resume focus does not require scroll');
      await page.screenshot({path:join(out,`saved-focus-${width}.png`)});
      await page.keyboard.press('Enter');await page.locator('main[data-screen=S13][data-state=ready]').waitFor();
      assert.match(await page.evaluate(()=>location.hash),/^#\/club\//,'resume opens the confirmed club save');
    }
    rows.push({width,height,first,keyboardScroll,saved});
    console.log(`PASS ${width}x${height}: career y=${first.career.y} bottom=${first.career.bottom}; club bottom=${first.club.bottom}; keyboard scroll=${keyboardScroll}; saved resume y=${saved.resume.y} bottom=${saved.resume.bottom}`);
    await context.close();
  }
  await writeFile(join(out,'metrics.json'),JSON.stringify(rows,null,2));
  console.log(`Evidence: ${out}`);
}finally{await browser.close();server.close()}
