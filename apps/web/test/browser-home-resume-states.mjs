// Optional synthetic browser fixture: exercise the real Home component in each
// retained-save state. Commands and reloads are recorded locally; no live API.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, basename, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const { chromium }=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const out=process.env.OUT_DIR||await mkdtemp(join(tmpdir(),'playball-home-resume-states-'));
const source=fileURLToPath(new URL('../src/',import.meta.url));
const entry=`
import {createRoot} from 'react-dom/client';
import {Home} from './screens/Home.js';
import logo from '../../../docs/design/assets/brand/logo-mark.svg';
import './styles.css';
const state=new URL(location.href).searchParams.get('state')||'ready';
const data={saves:[{saveId:'confirmed-save',mode:'CAREER',title:'아주긴한글선수이름열두자',revision:7,seasonLabel:'고교 3학년',phaseLabel:'1주차',savedAtLabel:'방금'}],archiveCount:0,resume:{saveId:'confirmed-save',label:'1주차'}};
window.calls={resume:[],reload:0,new:[]};
createRoot(document.getElementById('root')).render(<><aside aria-label="체험 모드 안내" style={{margin:0,padding:'12px 16px',background:'#fff1c2',color:'#382800',textAlign:'center'}}><strong>체험 모드</strong> · 진행 상황은 이 화면을 열어 둔 동안만 유지됩니다. 새로고침하거나 창을 닫으면 초기화됩니다.</aside><Home logo={logo} data={data} state={state} onResume={id=>window.calls.resume.push(id)} onNew={mode=>window.calls.new.push(mode)} onReload={()=>window.calls.reload++}/></>);
`;
const compiled=await build({stdin:{contents:entry,loader:'tsx',resolveDir:source},bundle:true,write:false,format:'esm',jsx:'automatic',outdir:'/virtual-out',entryNames:'fixture',external:['/art/*','/fonts/*'],loader:{'.svg':'file'},define:{'process.env.NODE_ENV':'"production"'}});
const files=new Map(compiled.outputFiles.map(f=>['/'+basename(f.path),f.contents]));const mime={'.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.webp':'image/webp'};
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script></html>');
 if(/^\/(?:art\/[\w.-]+\.webp|fonts\/[\w.-]+\.woff2)$/.test(path)){try{const data=await readFile(fileURLToPath(new URL('../public'+path,import.meta.url)));return res.writeHead(200,{'content-type':mime[extname(path)]}).end(data)}catch{return res.writeHead(404).end()}}
 const data=files.get(path);if(data)return res.writeHead(200,{'content-type':mime[extname(path)]||'application/octet-stream'}).end(data);return res.writeHead(404).end();
});
await mkdir(out,{recursive:true});const browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}:{});const results=[];
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 for(const [width,height] of [[320,568],[390,844],[1440,900]]){
  const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'});await context.route('**/*',r=>r.request().url().startsWith(url+'/')?r.continue():r.abort());const page=await context.newPage();
  for(const state of ['ready','loading','saving','error']){
   await page.goto(url+'/?state='+state);await page.locator(`main[data-state=${state}]`).waitFor();await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(img=>img.decode()))});
   const resume=page.getByRole('button',{name:'이어하기',exact:true});assert.equal(await resume.count(),1);assert.equal(await page.locator('.home-resume__name').innerText(),'아주긴한글선수이름열두자');
   const metrics=await resume.evaluate(el=>{const b=el.getBoundingClientRect();return{y:b.y,bottom:b.bottom,h:b.height,hero:!!el.closest('.home-hero__resume'),disabled:el.disabled,scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth}});
   assert.equal(metrics.hero,true);assert.equal(metrics.scrollWidth,width);assert.equal(metrics.disabled,state!=='ready');assert.ok(metrics.h>=44);
   if(state==='ready'){
    assert.ok(metrics.y>=0&&metrics.bottom<=height,`long-name resume first-fold at ${width}: ${JSON.stringify(metrics)}`);
    await page.screenshot({path:join(out,`resume-long-${width}.png`)});await page.keyboard.press('Tab');assert.equal(await resume.evaluate(el=>el===document.activeElement),true);assert.ok(await page.evaluate(()=>scrollY)<=1);await page.screenshot({path:join(out,`resume-focus-${width}.png`)});await page.keyboard.press('Enter');assert.deepEqual(await page.evaluate(()=>window.calls.resume),['confirmed-save']);
   }else if(state==='error'){
    const reload=page.getByRole('button',{name:'저장 다시 확인'});await reload.focus();await page.keyboard.press('Enter');assert.equal(await page.evaluate(()=>window.calls.reload),1);assert.equal(await page.evaluate(()=>window.calls.resume.length),0);if(width===390)await page.screenshot({path:join(out,'resume-error-390.png'),fullPage:true});
   }else{
    assert.equal(await page.locator('main').getAttribute('aria-busy'),'true');await page.keyboard.press('Tab');await page.keyboard.press('Enter');assert.equal(await page.evaluate(()=>window.calls.resume.length),0);if(width===390)await page.screenshot({path:join(out,`resume-${state}-390.png`)});
   }
   results.push({width,height,state,...metrics});
  }
  await context.close();
 }
 await writeFile(join(out,'metrics.json'),JSON.stringify(results,null,2));console.log(`PASS ${results.length} confirmed save resume state cases; ${out}`);
}finally{await browser.close();server.close()}
