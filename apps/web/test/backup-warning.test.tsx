import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { BackupSizeWarning } from '../src/screens/Backup.js';

const threshold = 5 * 1024 * 1024;
const old = { byteSize: 10 * 1024 * 1024 + 1, createdAt: '2027-01-01T00:00:00Z' };
const current = (byteSize: number) => ({ byteSize, createdAt: '2027-01-02T00:00:00Z' });

test('backup advisory appears only from the newest returned file at or above 5 MiB, not from a live size estimate', () => {
  assert.equal(renderToStaticMarkup(<BackupSizeWarning backups={[]} />), '');
  assert.equal(renderToStaticMarkup(<BackupSizeWarning backups={[current(threshold - 1), old]} />), '');
  assert.equal(renderToStaticMarkup(<BackupSizeWarning backups={[old, current(threshold - 1)]} />), '');
  for (const backup of [current(threshold), current(8 * 1024 * 1024), current(old.byteSize)]) {
    const markup = renderToStaticMarkup(<BackupSizeWarning backups={[old, backup]} />);
    assert.match(markup, /role="status"/);
    assert.match(markup, /최근 백업 파일이 5 MiB 이상/);
    assert.match(markup, /현재 게임 데이터 크기는 다를 수 있으니/);
    assert.match(markup, /일반 백업 한도인 10 MiB/);
    assert.doesNotMatch(markup, /<button|disabled|role="alert"/);
  }
});
