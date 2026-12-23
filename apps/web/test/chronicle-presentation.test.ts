import assert from 'node:assert/strict';
import test from 'node:test';
import { ChronicleTooLarge, presentChronicle, type ChroniclePresenter } from '../src/chronicle-presentation.js';

const payload = '{"exportSchemaVersion":1,"kind":"CHRONICLE_JSON","notAGameBackup":true,"playerDisplayName":"오하늘"}\n';
const file = { blob: new Blob([payload], { type: 'application/json;charset=utf-8' }), fileName: '오하늘.json' };

test('Android uses the actual picker result and does not fall through to a browser download', async () => {
  let calls = 0;
  const deps: ChroniclePresenter = { platform: () => 'android', browser: () => assert.fail('unexpected browser download'),
    native: async input => { assert.deepEqual(input, { fileName: file.fileName, payload }); return { saved: ++calls === 1 }; } };
  assert.equal(await presentChronicle(file, deps), 'saved');
  assert.equal(await presentChronicle(file, deps), 'cancelled');
  assert.equal(calls, 2);
  await assert.rejects(presentChronicle(file, { ...deps, native: async () => { throw new Error('provider refused'); } }), /provider refused/);
});
test('desktop keeps the existing browser download, without invoking the Android bridge', async () => {
  let calls = 0;
  const deps: ChroniclePresenter = { platform: () => 'web', native: async () => assert.fail('unexpected bridge'),
    browser: input => { assert.equal(input, file); calls++; } };
  assert.equal(await presentChronicle(file, deps), 'started');
  assert.equal(calls, 1);
});

test('a larger future native chronicle has an explicit failure and never opens the picker', async () => {
  const large = new Blob([new Uint8Array(128 * 1024 + 1)]);
  const deps: ChroniclePresenter = { platform: () => 'android', native: async () => assert.fail('picker should not open'),
    browser: () => assert.fail('must not silently switch modes') };
  await assert.rejects(presentChronicle({ ...file, blob: large }, deps), ChronicleTooLarge);
});
