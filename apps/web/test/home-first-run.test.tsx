import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Home } from '../src/screens/Home.js';
import type { HomeData } from '../src/model.js';

const empty: HomeData = { saves: [], archiveCount: 0, resume: null };
const saved: HomeData = { saves: [{ saveId: 'fixture', title: '합성 선수', mode: 'CAREER', seasonLabel: '고교', phaseLabel: '시즌 전', savedAtLabel: '방금', revision: 1 }], archiveCount: 0, resume: { saveId: 'fixture', label: '시즌 전' } };
const noop = () => undefined;
const getButton = (html: string, title: string) => html.match(new RegExp(`<button[^>]*>${title}</button>`, 'g')) ?? [];

test('confirmed first run moves each real start action into the hero without duplicate controls', () => {
  const html = renderToStaticMarkup(<Home data={empty} onNew={noop} />);
  const heroActions = html.match(/<nav class="home-hero__actions"[^>]*>[\s\S]*?<\/nav>/)?.[0];
  assert.ok(heroActions);
  for (const title of ['새 커리어', '새 구단']) {
    assert.equal(getButton(html, title).length, 1);
    assert.equal(getButton(heroActions, title).length, 1);
    assert.doesNotMatch(getButton(heroActions, title)[0]!, /disabled=""/);
  }
  assert.match(getButton(heroActions, '새 커리어')[0]!, /class="btn primary"/);
  assert.match(getButton(heroActions, '새 커리어')[0]!, /aria-describedby="home-career-mode-description"/);
  assert.match(html, /id="home-career-mode-description"/);
  assert.match(html, /id="home-club-mode-description"/);
  assert.match(html, /최근 세이브가 없습니다/);
});

test('existing saves keep resume primary; unknown or errored state does not start a new game', () => {
  const html = renderToStaticMarkup(<Home data={saved} onResume={noop} onNew={noop} />);
  assert.doesNotMatch(html, /home-hero__actions/);
  assert.match(getButton(html, '이어하기')[0]!, /class="btn primary"/);
  assert.doesNotMatch(getButton(html, '새 커리어')[0]!, /class="btn primary"/);
  for (const data of [null, empty]) {
    for (const state of ['loading', 'error', 'conflict'] as const) {
      const pending = renderToStaticMarkup(<Home data={data} state={state} onNew={noop} />);
      assert.equal(getButton(pending, '새 커리어').length, 1);
      assert.equal(getButton(pending, '새 구단').length, 1);
      assert.match(getButton(pending, '새 커리어')[0]!, /disabled=""/);
      assert.match(getButton(pending, '새 구단')[0]!, /disabled=""/);
    }
  }
});


test('confirmed returning save has exactly one contextual resume CTA and keeps the visible save summary', () => {
  for (const state of ['ready', 'loading', 'saving', 'error'] as const) {
    const html = renderToStaticMarkup(<Home data={saved} state={state} onResume={noop} onNew={noop} />);
    const resume = getButton(html, '이어하기');
    assert.equal(resume.length, 1);
    assert.match(html, /home-hero__resume-label[^>]*>최근 저장 · <strong>합성 선수<\/strong>/);
    assert.match(resume[0]!, /aria-describedby="home-hero-resume-context"/);
    assert.match(resume[0]!, /class="btn primary"/);
    assert.match(html, /class="home-resume__name">합성 선수<\/strong>/);
    if (state === 'ready') assert.doesNotMatch(resume[0]!, /disabled=""/);
    else assert.match(resume[0]!, /disabled=""/);
  }
  // No selected save must not invent a resume action; the saved-game list remains.
  const unavailable = renderToStaticMarkup(<Home data={{ ...saved, resume: null }} onResume={noop} onNew={noop} />);
  assert.equal(getButton(unavailable, '이어하기').length, 0);
  assert.match(unavailable, /저장된 게임/);
});
