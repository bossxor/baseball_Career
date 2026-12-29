// Optional fixture-only browser check: recovery controls at phone and desktop widths.
// This never connects to a live backend, and deliberately leaves artwork unavailable.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const source = process.env.CAREER_BROWSER_SOURCE || fileURLToPath(new URL('../src/', import.meta.url));
const entry = `
import {createRoot} from 'react-dom/client';
import {App} from './App.js';
import {ApiError} from './errors.js';
import {createFixtureApi} from './fixtures.js';
(async()=>{
  const api=createFixtureApi();
  await api.create({commandId:'fixture-career',name:'선수 검증',kind:'HITTER',position:'CF',throws:'R',bats:'L',pitchForm:null,archetype:'BALANCED',focus:['CONTACT','POWER','DISCIPLINE','RUNNING']});
  await api.createClub({commandId:'fixture-club',clubId:'LG'});
  const home=api.home.bind(api), act=api.act.bind(api), choose=api.choose.bind(api), club=api.clubCommand.bind(api);
  let firstHome=true, firstAct=true, firstChoose=true, firstClub=true;
  api.home=async()=>{if(firstHome){firstHome=false;throw new Error('fixture home unavailable')}return home()};
  api.act=async(...args)=>{if(firstAct){firstAct=false;throw new ApiError('REVISION_CONFLICT')}return act(...args)};
  api.choose=async(...args)=>{if(firstChoose){firstChoose=false;throw new ApiError('REVISION_CONFLICT')}return choose(...args)};
  api.clubCommand=async(...args)=>{if(firstClub){firstClub=false;throw new ApiError('REVISION_CONFLICT')}return club(...args)};
  createRoot(document.getElementById('root')).render(<App api={api}/>);
})();
`;
const compiled = await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: source }, bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': JSON.stringify('production'), 'import.meta.env.BASE_URL': JSON.stringify('/') }, logLevel: 'silent' });
const server = createServer((req, res) => {
  if (req.url === '/fixture.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(compiled.outputFiles[0].text);
  if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script src="/fixture.js"></script>');
  res.writeHead(404).end();
});
const browser = await chromium.launch(process.env.CHROMIUM_BIN ? { executablePath: process.env.CHROMIUM_BIN, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {});
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  for (const width of [320, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: width === 320 ? 568 : 900 }, reducedMotion: 'reduce' });
    await context.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    const page = await context.newPage();
    const ready = screen => page.waitForFunction(id => document.querySelector('main')?.dataset.screen === id && document.querySelector('main')?.dataset.state === 'ready', screen);
    const conflict = () => page.waitForSelector('main[data-state="conflict"]');
    const press = async name => { const control = page.getByRole('button', { name, exact: true }); await control.focus(); await page.keyboard.press('Enter'); };
    await page.goto(url);
    await page.locator('main[data-state="error"]').waitFor();
    assert.equal(await page.getByRole('button', { name: '새 커리어', exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: '새 구단', exact: true }).isDisabled(), true);
    assert.equal(await page.getByText('최근 세이브가 없습니다.', { exact: false }).count(), 0);
    await press('저장 다시 확인'); await ready('S01');
    await press('이어하기'); await ready('S03');
    await page.getByRole('heading', { name: '선수 검증' }).waitFor();
    await press('진행'); await conflict();
    assert.equal(await page.getByRole('button', { name: '진행', exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: '유형 변경', exact: true }).isEnabled(), true);
    await press('최신 저장 불러오기'); await ready('S03');
    assert.equal(await page.getByRole('button', { name: '진행', exact: true }).isEnabled(), true);
    await press('유형 변경'); await ready('S22');
    await page.getByRole('radio', { name: '유지', exact: true }).check();
    await press('확정'); await conflict();
    assert.equal(await page.getByRole('button', { name: '확정', exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole('radio', { name: '유지', exact: true }).isDisabled(), true);
    await press('최신 저장 불러오기'); await ready('S22');
    assert.equal(await page.getByRole('button', { name: '확정', exact: true }).isDisabled(), true, 'reload clears the stale selection');
    await press('뒤로'); await ready('S03'); await press('뒤로'); await ready('S01');
    await press('다른 게임 선택');
    await page.getByRole('button', { name: /LG.*구단/ }).click(); await ready('S13');
    await press('시즌 시작'); await conflict();
    assert.equal(await page.getByRole('button', { name: '시즌 시작', exact: true }).isDisabled(), true);
    assert.equal(await page.locator('nav[aria-label="이동"] button').first().isEnabled(), true);
    await press('최신 저장 불러오기'); await ready('S13');
    assert.equal(await page.getByRole('button', { name: '시즌 시작', exact: true }).isEnabled(), true);
    console.log('PASS', width, 'home recovery, career/decision/club stale-command prevention, keyboard reload (fixture-only)');
    await context.close();
  }
} finally { await browser.close(); server.close(); }
