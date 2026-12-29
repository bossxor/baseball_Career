import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClubView } from '../src/screens/Club.js';
import type { ClubScreen } from '../src/model.js';

const lineup: ClubScreen = {
  screenId: 'S15', title: '라인업',
  lines: [
    { label: '저장된 선발', value: '합성 선발' },
    ...Array.from({ length: 9 }, (_, i) => ({ label: `타순 ${i + 1}번`, value: `합성 타자 ${i + 1}` })),
    { label: '불펜 · 마무리', value: '합성 마무리' },
    { label: '불펜 · 중간계투', value: '합성 계투' },
  ],
  commands: [
    { id: 'auto', label: '자동 편성', type: 'CLUB_LINEUP', payload: { auto: true } },
    { id: 'clear', label: '라인업 해제', type: 'CLUB_LINEUP', payload: { clear: true } },
    { id: 'pen', label: '불펜 자동', type: 'CLUB_BULLPEN', payload: { auto: true } },
    { id: 'pen-clear', label: '불펜 해제', type: 'CLUB_BULLPEN', payload: { clear: true } },
  ],
  links: [{ screenId: 'S13', label: '홈' }],
};
const noop = () => undefined;

test('S15 exposes numbered batting names and named bullpen roles in a semantic list with native controls', () => {
  const html = renderToStaticMarkup(<ClubView view={lineup} onOpen={noop} onBack={noop} onCommand={noop} />);
  assert.match(html, /aria-label="라인업 현황"/);
  const list = html.match(/<ul class="club-stat-grid" aria-label="선발·타순·불펜">([\s\S]*?)<\/ul>/)?.[1];
  assert.ok(list);
  assert.equal((list.match(/<li /g) ?? []).length, 12);
  for(let slot=1;slot<=9;slot++)assert.match(list,new RegExp(`<span>타순 ${slot}번</span> <strong>합성 타자 ${slot}</strong>`));
  assert.match(list, /<span>불펜 · 마무리<\/span> <strong>합성 마무리<\/strong>/);
  assert.doesNotMatch(list, /\bCP\b|\bMR\b/);
  for(const title of ['자동 편성','라인업 해제','불펜 자동','불펜 해제'])assert.match(html,new RegExp(`<button type="button"[^>]*>${title}</button>`));
  assert.doesNotMatch(html, /draggable=/);
  const stale = renderToStaticMarkup(<ClubView view={lineup} state="conflict" onOpen={noop} onBack={noop} onCommand={noop} onReload={noop} />);
  for(const title of ['자동 편성','라인업 해제','불펜 자동','불펜 해제'])assert.match(stale,new RegExp(`<button[^>]*disabled=""[^>]*>${title}</button>`));
});

test('S15 label specialization does not change other club screens', () => {
  const html = renderToStaticMarkup(<ClubView view={{ ...lineup, screenId: 'S14', title: '선수단', lines: [{ label: '1군', value: '합성 선수' }] }} onOpen={noop} onBack={noop} onCommand={noop} />);
  assert.match(html, /aria-label="구단 현황"/);
  assert.match(html, /<ul class="club-stat-grid" aria-label="내용">/);
  assert.doesNotMatch(html, /선발·타순·불펜/);
});
