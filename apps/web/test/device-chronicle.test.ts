import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalApi } from '../src/local-api.js';
import { ApiError } from '../src/errors.js';

test('the device adapter exports through the local readonly route without account credentials or private-file requests', async t => {
  const requests: { path: string; method: string; body?: string }[] = [];
  class WorkerDouble extends EventTarget {
    postMessage(req: { id: number; path: string; method: string; body?: string }) {
      requests.push(req);
      const result = req.path === '/api/saves/unknown/device-chronicle'
        ? [404, { code: 'SAVE_NOT_FOUND' }]
        : [200, { fileName: '오하늘.json', payload: '{"kind":"CHRONICLE_JSON"}\n' }];
      this.dispatchEvent(new MessageEvent('message', { data: { id: req.id, reply: result } }));
    }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: WorkerDouble });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'Worker', previous);
    else Reflect.deleteProperty(globalThis, 'Worker');
  });

  const api = createLocalApi();
  assert.equal(api.supportsOfflineChronicle, true);
  const first = await api.exportChronicle('local-오');
  assert.equal(first.fileName, '오하늘.json');
  assert.equal(await first.blob.text(), '{"kind":"CHRONICLE_JSON"}\n');
  assert.match(first.blob.type, /^application\/json/);
  await assert.rejects(api.exportChronicle('unknown'), (err: unknown) => err instanceof ApiError && err.code === 'SAVE_NOT_FOUND');
  assert.deepEqual(requests.map(({ path, method, body }) => [path, method, body]), [
    ['/api/saves/local-%EC%98%A4/device-chronicle', 'GET', undefined],
    ['/api/saves/unknown/device-chronicle', 'GET', undefined],
  ]);
});
