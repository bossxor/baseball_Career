import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Settings } from '../src/screens/Settings.js';

test('S21 honestly describes unavailable settings, only points to real authenticated logout', () => {
  for (const accountToolbar of [false, true]) {
    const html = renderToStaticMarkup(<Settings accountToolbar={accountToolbar} onBack={() => {}} />);
    assert.match(html, /data-screen="S21"/);
    assert.match(html, /aria-label="설정 안내" tabindex="-1"/);
    assert.match(html, /환경설정과 계정 삭제 기능은 아직 제공하지 않습니다/);
    assert.match(html, /홈으로 돌아가기/);
    assert.equal(html.includes('계정 관리 메뉴'), accountToolbar);
    assert.doesNotMatch(html, /<input|>계정 삭제<|>로그아웃</);
  }
});
