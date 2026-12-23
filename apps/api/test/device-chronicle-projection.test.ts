import assert from 'node:assert/strict';
import test from 'node:test';
import { projectChronicle } from '../src/chronicle-projection.js';

const meta = { phase: 'BOOT', revision: '9007199254740993', at: '2026-12-23T12:00:00.000Z' };

test('device and server share an allowlist, not the underlying save or record', () => {
  const hidden = 'PRIVATE_TEST_MARKER';
  const state = { token: hidden, career: { protagonistKey: 'p', world: {
    seasonKey: 'year2', seed: hidden, players: { p: { name: '오/하늘', age: 18, scouting: hidden } },
  }, phaseContext: { phase: 'REGULAR' }, records: { games: {
    old: { scope: { seasonKey: 'year1' }, worldDay: 365 }, current: { scope: { seasonKey: 'year2' }, worldDay: 11, narrative: hidden },
  } } } };
  const result = projectChronicle(state, meta);
  assert.deepEqual(result, projectChronicle(state, meta));
  assert.equal(result.fileName, '다시플레이볼_오_하늘_연대기.json');
  assert.ok(!result.payload.includes(hidden));
  const doc = JSON.parse(result.payload);
  assert.deepEqual(Object.keys(doc).sort(), ['exportSchemaVersion','presentationVersion','kind','notAGameBackup','playerDisplayName','scope','createdGameInstant','moments'].sort());
  assert.equal(doc.playerDisplayName, '오/하늘');
  assert.equal(doc.notAGameBackup, true);
  assert.equal(doc.moments[0].gameInstant, meta.at);
  assert.deepEqual(doc.moments[0].rawStats, { day: 11, phase: 'REGULAR', revision: meta.revision, seasonKey: 'year2' });
});
test('legacy creation snapshot exports a named CREATED moment without a private snapshot', () => {
  const doc = JSON.parse(projectChronicle({ ui: { protagonist: { name: '오하늘' }, day: 0 } }, meta).payload);
  assert.equal(doc.playerDisplayName, '오하늘');
  assert.equal(doc.moments[0].type, 'CREATED');
  assert.deepEqual(doc.moments[0].rawStats, { day: 0, phase: 'BOOT', revision: meta.revision });
});
