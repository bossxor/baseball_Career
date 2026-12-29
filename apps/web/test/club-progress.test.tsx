import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClubView, clubAdvanceMessage } from '../src/screens/Club.js';
import type { ClubAdvanceProgress, ClubScreen } from '../src/model.js';

const partial: ClubAdvanceProgress = { stopReason: 'CHUNK_LIMIT', daysClosed: 0, plateAppearances: 100, completedInnings: 20, nextWorldDay: 31, gameRevision: 2 };
const view: ClubScreen = { title: '구단 홈', screenId: 'S13', lines: [], links: [], advanceProgress: partial,
  commands: [{ id:'day', label:'당일 계속 진행', type:'CLUB_ADVANCE', payload:{ maxDays:1 } }] };

test('partial day UI reports zero completed dates and normal continue, finalized day reports authoritative one', () => {
  assert.match(clubAdvanceMessage(partial), /완료한 날짜: 0일/);
  assert.match(clubAdvanceMessage(partial), /다음 처리 날짜: 31일/);
  const incomplete = renderToStaticMarkup(<ClubView view={view} onOpen={() => {}} onCommand={() => {}} onBack={() => {}} />);
  assert.match(incomplete, /role="status"[^>]*>직전 진행 완료한 날짜: 0일/);
  assert.match(incomplete, />당일 계속 진행<\/button>/);
  assert.doesNotMatch(incomplete, /완료한 날짜: 1일/);
  assert.match(clubAdvanceMessage({ ...partial, stopReason:'DAY_CLOSED', daysClosed:1, nextWorldDay:32 }), /완료한 날짜: 1일.*다음 처리 날짜: 32일/);
  assert.doesNotMatch(clubAdvanceMessage({ ...partial, stopReason:'ENGINE_LIMIT' }), /계속 진행/);
});
