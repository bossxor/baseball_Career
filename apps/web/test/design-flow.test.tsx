import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Home } from '../src/screens/Home.js';
import { Career } from '../src/screens/Career.js';
import { Decision } from '../src/screens/Decision.js';
import { ClubView } from '../src/screens/Club.js';
import type { CareerView, ClubScreen, DecisionView, HomeData } from '../src/model.js';
import { SCREEN_TITLES } from '../src/screen-states.js';

const noop = () => undefined;
const button = (html: string, label: string) => {
  const opening = html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0];
  assert.ok(opening, `button ${label} is rendered`);
  return opening;
};
const saveData: HomeData = { saves: [{ saveId: 'a', mode: 'CAREER', title: '선수 A', seasonLabel: '고교', phaseLabel: '시즌 전', savedAtLabel: '방금', revision: 1 }], archiveCount: 0, resume: null };

const career: CareerView = {
  saveId: 'a', protagonist: { name: '선수 A', kindLabel: '타자', positionLabel: '중견수', ageLabel: '18세' },
  stage: { leagueLabel: '고교', teamName: '가상고', seasonLabel: '3학년', phaseLabel: '1주차' },
  progress: { mode: 'ONE_GAME', alternatives: ['ONE_GAME', 'ONE_WEEK'] }, pendingEventTitle: null,
  recentRecords: [{ label: '안타', value: '2' }, { label: '안타', value: '1' }],
  nextActions: [{ id: 'advance', label: '진행', kind: 'ADVANCE', primary: true }, { id: 'open:S06', label: '사건 확인', kind: 'OPEN_SCREEN' }],
};
const decision: DecisionView = {
  screenId: 'S06', saveId: 'a', summary: [{ label: '상황', value: '선택 필요' }],
  options: [{ id: 'a', label: '선택 A' }, { id: 'b', label: '선택 B', disabledReason: '조건 미충족' }],
};
const club: ClubScreen = {
  screenId: 'S13', title: 'S13', lines: [{ label: '구단', value: '가상 구단' }],
  links: [{ screenId: 'S15', label: 'S15' }], commands: [{ id: 'advance', label: '1일 진행', type: 'CLUB_ADVANCE', payload: { maxDays: 1 } }],
};

test('S01 separates art, verified saves and starting modes; recovery cannot start a new game', () => {
  const loading = renderToStaticMarkup(<Home data={null} state="loading" onNew={noop} />);
  assert.doesNotMatch(loading, /최근 세이브가 없습니다/);
  assert.match(button(loading, '새 커리어'), /disabled=""/);
  assert.match(button(loading, '새 구단'), /disabled=""/);
  assert.match(loading, /home-hero-2026-v1-mobile\.webp/);
  assert.match(loading, /<img[^>]*home-hero-2026-v1\.webp[^>]*alt=""[^>]*width="1440"[^>]*height="810"/);
  const failed = renderToStaticMarkup(<Home data={null} state="error" onNew={noop} onReload={noop} />);
  assert.doesNotMatch(failed, /최근 세이브가 없습니다/);
  assert.doesNotMatch(button(failed, '저장 다시 확인'), /disabled=""/);
  assert.match(button(failed, '새 커리어'), /disabled=""/);
  const ready = renderToStaticMarkup(<Home data={saveData} onSelect={noop} onNew={noop} />);
  assert.match(ready, /저장된 게임/);
  assert.match(ready, /선수 A/);
  assert.doesNotMatch(button(ready, '새 커리어'), /disabled=""/);
});

test('S03 displays only supplied scoreboard data and prevents a stale game mutation while keeping read-only routes', () => {
  const html = renderToStaticMarkup(<Career view={career} state="conflict" onReload={noop} />);
  assert.match(html, /career-overview/);
  assert.match(html, /가상고/);
  assert.match(html, /career-stat-grid/);
  assert.equal((html.match(/name="progress-mode"/g) ?? []).length, 2, 'duplicate default mode is deduplicated');
  assert.match(button(html, '진행'), /disabled=""/);
  assert.doesNotMatch(button(html, '사건 확인'), /disabled=""/);
  assert.doesNotMatch(button(html, '최신 저장 불러오기'), /disabled=""/);
});

test('decision confirmation is disabled for a missing, unavailable or stale selection', () => {
  for (const selectedId of ['missing', 'b']) {
    assert.match(button(renderToStaticMarkup(<Decision view={decision} screenId="S06" selectedId={selectedId} />), '확정'), /disabled=""/);
  }
  assert.doesNotMatch(button(renderToStaticMarkup(<Decision view={decision} screenId="S06" selectedId="a" />), '확정'), /disabled=""/);
  const stale = renderToStaticMarkup(<Decision view={decision} screenId="S06" selectedId="a" state="conflict" onReload={noop} />);
  assert.match(button(stale, '확정'), /disabled=""/);
  assert.equal((stale.match(/<input[^>]*disabled=""/g) ?? []).length, 2);
  assert.doesNotMatch(button(stale, '최신 저장 불러오기'), /disabled=""/);
});

test('club report preserves server data, uses official screen names for fixture codes and blocks stale commands', () => {
  const html = renderToStaticMarkup(<ClubView view={club} state="conflict" onBack={noop} onOpen={noop} onReload={noop} onCommand={noop} />);
  assert.match(html, /club-frontoffice-2026-v1-mobile\.webp/);
  assert.match(html, /<img[^>]*club-frontoffice-2026-v1\.webp[^>]*alt=""/);
  assert.match(html, /가상 구단/);
  assert.match(html, /<ul[^>]*aria-label="내용"/);
  assert.match(button(html, '1일 진행'), /disabled=""/);
  assert.doesNotMatch(button(html, SCREEN_TITLES.S15), /disabled=""/);
});
