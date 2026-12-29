import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Login } from '../src/screens/Login.js';
import { Create } from '../src/screens/Create.js';
import { CREATION_STEPS, emptyDraft } from '../src/creation.js';
import type { CreationDraft, FieldErrors } from '../src/creation.js';

function assertDescriptionsExist(html: string) {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]));
  for (const match of html.matchAll(/\saria-(?:describedby|labelledby)="([^"]+)"/g)) {
    for (const id of match[1]!.split(/\s+/)) assert.ok(ids.has(id), `missing element for ARIA reference ${id}`);
  }
}

test('login describes both fields only when a general error is actually rendered', () => {
  const ready = renderToStaticMarkup(<Login onSubmit={() => undefined} />);
  assertDescriptionsExist(ready);
  assert.doesNotMatch(ready, /aria-describedby="login-error"/);
  const failed = renderToStaticMarkup(<Login onSubmit={() => undefined} error="로그인에 실패했습니다." />);
  assertDescriptionsExist(failed);
  assert.equal((failed.match(/aria-describedby="login-error"/g) ?? []).length, 2);
  assert.doesNotMatch(failed, /aria-invalid=/, 'a general authentication error should not blame a specific field');
});

test('creation always renders every described-by target, with or without validation errors', () => {
  const draft: CreationDraft = { ...emptyDraft(), kind: 'PITCHER', position: 'SP' };
  const errors: FieldErrors = { name: '이름 확인', kind: '종류 확인', position: '포지션 확인', throws: '투구 손 확인', bats: '타석 확인', pitchForm: '폼 확인', archetype: '유형 확인', focus: '집중 육성 확인' };
  for (const step of CREATION_STEPS) {
    const ready = renderToStaticMarkup(<Create draft={draft} step={step} />);
    const invalid = renderToStaticMarkup(<Create draft={draft} step={step} errors={errors} />);
    assertDescriptionsExist(ready);
    assertDescriptionsExist(invalid);
    if (step === 'NAME') {
      assert.match(ready, /aria-describedby="name-help"/);
      assert.match(invalid, /aria-describedby="name-help name-error"/);
    }
    if (step === 'HANDS') {
      assert.match(invalid, /aria-describedby="throws-error"/);
      assert.match(invalid, /aria-describedby="bats-error"/);
      assert.match(invalid, /aria-describedby="form-error"/);
    }
  }
});
