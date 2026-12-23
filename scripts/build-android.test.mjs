import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildAndroid } from './build-android.mjs';

// Exercise the real child-process launchers without an SDK or network. These tiny
// fixtures log commands; only CI's separate SDK job builds an actual APK.
function fixture(t, gradleBody) {
  const root = mkdtempSync(join(tmpdir(), '플레이볼 Android build '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const web = join(root, 'apps', 'web'), android = join(web, 'android'), apkDir = join(android, 'app/build/outputs/apk/debug');
  mkdirSync(apkDir, { recursive: true });
  mkdirSync(join(android, 'app/src/main/assets/public'), { recursive: true });
  const stale = join(android, 'app/src/main/assets/public/old.txt');
  writeFileSync(stale, 'old web asset'); writeFileSync(join(apkDir, 'app-debug.apk'), 'old build');
  const npmCli = join(root, 'npm cli fixture.mjs'), capCli = join(root, 'cap cli fixture.mjs');
  const trace = join(root, 'trace.jsonl');
  const logger = "import fs from 'node:fs'; fs.appendFileSync(process.env.TRACE, JSON.stringify(process.argv.slice(2))+'\\n');";
  writeFileSync(npmCli, logger);
  writeFileSync(capCli, logger);
  writeFileSync(join(android, 'gradlew'), '#!/bin/sh\nset -eu\n' + gradleBody + '\n', { mode: 0o644 });
  const run = () => buildAndroid(root, { ...process.env, npm_execpath: npmCli, TRACE: trace, VITE_API_BASE: '' }, capCli);
  return { run, stale, trace };
}

test('cold workspace build precedes Capacitor; non-executable POSIX wrapper and paths with spaces work', {skip:process.platform==='win32'}, t => {
  const {run,trace,stale}=fixture(t, 'test "$1" = assembleDebug\nmkdir -p app/build/outputs/apk/debug\nprintf new > app/build/outputs/apk/debug/app-debug.apk');
  assert.equal(readFileSync(run(),'utf8'),'new');
  assert.deepEqual(readFileSync(trace,'utf8').trim().split('\n').map(s=>JSON.parse(s)),[['run','build'],['sync','android']]);
  assert.throws(()=>readFileSync(stale),{code:'ENOENT'});
});
test('a zero-exit wrapper cannot disguise a missing APK or reuse the previous one', {skip:process.platform==='win32'}, t => {
  assert.throws(fixture(t,'exit 0').run,/did not produce.*app-debug\.apk/i);
});
test('an empty debug output is not an APK', {skip:process.platform==='win32'}, t => {
  assert.throws(fixture(t,'mkdir -p app/build/outputs/apk/debug\n: > app/build/outputs/apk/debug/app-debug.apk').run,/did not produce.*app-debug\.apk/i);
});
