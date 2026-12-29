import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, writeFile, readFile, mkdtemp } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const source = process.env.CAREER_BROWSER_SOURCE || fileURLToPath(new URL('../src/', import.meta.url));
const output = process.env.OUT_DIR || await mkdtemp(join(tmpdir(), 'playball-responsive-'));
const fixtureEntry = `
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { createFixtureApi } from './fixtures.js';
import { Login } from './screens/Login.js';
import logo from '../../../docs/design/assets/brand/logo-mark.svg';
import './styles.css';
(async () => {
 const api=createFixtureApi();
 const common={kind:'HITTER',position:'1B',throws:'R',bats:'R',pitchForm:null,archetype:'BALANCED',focus:['CONTACT','POWER','DISCIPLINE','RUNNING']};
 const {saveId:career}=await api.create({...common,commandId:'fixture-long-name',name:'아주긴한글선수이름열두자'});
 const {saveId:club}=await api.createClub({clubId:'LG',commandId:'fixture-club'});
 await api.clubCommand(club,'start','CLUB_START',{});
 const realCareer=api.career.bind(api);api.career=async(id)=>{
  const view=await realCareer(id);return {...view,stage:{...view.stage,teamName:'테스트프로야구구단이름'},recentRecords:[{label:'시즌 누적 예상 계약 총액',value:'1000000000000000000000000000 달러'},{label:'최근타율',value:'.302'},{label:'홈런',value:'26'}]};
 };
 const realDecision=api.decision.bind(api);api.decision=async(...args)=>{
  const view=await realDecision(...args);return {...view,summary:[{label:'계약금',value:'1000000000000000000000000000 달러'},...view.summary]};
 };
 const screen=new URL(location.href).searchParams.get('screen');
 const routes={home:'#/',career:'#/career/'+career,club:'#/club/'+club+'/S13',decision:'#/play/'+career+'/S08',create:'#/create'};
 if(screen==='login') createRoot(document.getElementById('root')).render(<Login onSubmit={()=>{}}/>);
 else {location.hash=routes[screen]||'#/';createRoot(document.getElementById('root')).render(<App api={api} logo={logo}/>)}
})();
`;
const compiled=await build({stdin:{contents:fixtureEntry,loader:'tsx',resolveDir:source},bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},outdir:'/virtual-out',external:['/art/*','/fonts/*'],entryNames:'fixture',loader:{'.ttf':'file','.svg':'file','.webp':'file','.png':'file','.jpg':'file'}});
const files=new Map(compiled.outputFiles.map(f=>['/'+basename(f.path),f.contents]));const types={'.js':'text/javascript','.css':'text/css','.ttf':'font/ttf','.woff2':'font/woff2','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg'};
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>');
 if(/^\/(?:art\/[\w.-]+\.webp|fonts\/[\w.-]+\.woff2)$/.test(path)){try{const data=await readFile(fileURLToPath(new URL('../public'+path,import.meta.url)));return res.writeHead(200,{'content-type':types[extname(path)]}).end(data);}catch{return res.writeHead(404).end();}}
 const data=files.get(path);if(data)return res.writeHead(200,{'content-type':types[extname(path)]||'application/octet-stream'}).end(data);res.writeHead(404).end();
});
await mkdir(output,{recursive:true});
const browser=await chromium.launch(process.env.CHROMIUM_BIN?{executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{});
const evidence=[];
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port;
 for(const width of [320,390,768,1440]){
  const ctx=await browser.newContext({viewport:{width,height:width<768?844:900},reducedMotion:'reduce'});
  await ctx.route('**/*',r=>r.request().url().startsWith(url+'/')?r.continue():r.abort());
  const page=await ctx.newPage();
  for(const screen of ['home','career','create','decision','club','login']){
   await page.goto(url+'/?screen='+screen);await page.locator('main').waitFor();await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(img=>img.decode().catch(()=>undefined)));});
   if(screen!=='login')await page.waitForFunction(()=>document.querySelector('main')?.dataset.state!=='loading');
   const metrics=await page.evaluate(()=>{
    const visible=e=>{const r=e.getBoundingClientRect();return r.height>0&&r.width>0};
    const small=[...document.querySelectorAll('button,input[type=text],input[type=email],input[type=password]')].filter(visible).map(e=>({label:e.textContent?.trim()||e.id||e.type,width:Math.round(e.getBoundingClientRect().width),height:Math.round(e.getBoundingClientRect().height)})).filter(e=>e.height<44||e.width<44);
    const overflow=[...document.querySelectorAll('main,main *')].filter(visible).filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,6).map(e=>({tag:e.tagName,cls:e.className,text:e.textContent?.slice(0,35),right:Math.round(e.getBoundingClientRect().right)}));
    return {innerWidth,scrollWidth:document.documentElement.scrollWidth,small,overflow,badImages:[...document.images].filter(img=>!img.complete||!img.naturalWidth).map(img=>img.currentSrc),font:document.fonts.check('16px NotoSansKR')&&document.fonts.check('28px BlackHanSans'),rootFont:getComputedStyle(document.documentElement).fontSize};
   });
   evidence.push({width,screen,...metrics});
   if([390,1440].includes(width))await page.screenshot({path:output+'/'+screen+'-'+width+'.png',fullPage:true});
  }
  if(width===320){await page.goto(url+'/?screen=career');await page.locator('main[data-state="ready"]').waitFor();await page.evaluate(()=>{document.documentElement.style.fontSize='32px'});const metric=await page.evaluate(()=>({innerWidth,scrollWidth:document.documentElement.scrollWidth}));evidence.push({width,screen:'career-200%',...metric});await page.screenshot({path:output+'/career-320-200.png',fullPage:true});}
  await ctx.close();
 }
 await writeFile(output+'/metrics.json',JSON.stringify(evidence,null,2));
 const failures=evidence.filter(x=>x.scrollWidth>x.innerWidth||x.small?.length||x.overflow?.length||x.badImages?.length||x.font===false);
 assert.deepEqual(failures,[],'no page overflow or undersized visible actions/text fields');
 console.log(`PASS ${evidence.length} responsive cases; screenshots and metrics: ${output}`);
}finally{await browser.close();server.close();}
