/**
 * Build web → Capacitor sync → assembleDebug.
 * VITE_API_BASE enables optional account saves and must be public HTTPS.
 * Without it, the APK runs with device saves only. Gradle uses its debug keystore.
 * Capacitor 8 needs JDK 21+ (JAVA_HOME).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function preferJdk21(env) {
  const next = { ...env };
  const candidates = [
    env.JAVA_HOME_21,
    'C:\\Program Files\\Microsoft\\jdk-21.0.12.101-hotspot',
    'C:\\Program Files\\Microsoft\\jdk-21',
  ].filter(Boolean);
  try {
    const ms = 'C:\\Program Files\\Microsoft';
    if (existsSync(ms)) {
      for (const name of readdirSync(ms)) {
        if (name.startsWith('jdk-21')) candidates.push(join(ms, name));
      }
    }
  } catch { /* ignore */ }
  for (const home of candidates) {
    if (home && existsSync(join(home, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac'))) {
      next.JAVA_HOME = home;
      next.PATH = `${join(home, 'bin')}${process.platform === 'win32' ? ';' : ':'}${env.PATH ?? ''}`;
      console.log(`Using JAVA_HOME=${home}`);
      return next;
    }
  }
  return next;
}

function run(cmd, args, cwd, env) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Android build step failed: ${args.at(-1) ?? cmd} (${result.signal ?? result.status})`);
}

export function buildAndroid(base, sourceEnv, capCli = fileURLToPath(import.meta.resolve('@capacitor/cli/bin/capacitor'))) {
  const web = join(base, 'apps', 'web'), android = join(web, 'android');
  const env = preferJdk21(sourceEnv);
  const npmCli = env.npm_execpath;
  if (!npmCli) throw new Error('Run npm run build:android from the workspace root.');
  env.VITE_API_BASE = (env.VITE_API_BASE ?? loadEnv('production', web).VITE_API_BASE ?? '').trim();
  if (env.VITE_API_BASE) {
    run(process.execPath, [join(base, 'scripts', 'assert-android-api-base.mjs')], base, env);
  }

  // The web typecheck also imports engine and db from its integration tests. Build
  // the workspace in dependency order; never rely on dist/ from an earlier run.
  run(process.execPath, [npmCli, 'run', 'build'], base, env);
  if (!existsSync(join(android, 'app'))) run(process.execPath, [capCli, 'add', 'android'], web, env);
  // Removed web assets and old APK entries must not carry into the next build.
  rmSync(join(android, 'app', 'src', 'main', 'assets', 'public'), { recursive: true, force: true });
  rmSync(join(android, 'app', 'build', 'outputs', 'apk'), { recursive: true, force: true });
  run(process.execPath, [capCli, 'sync', 'android'], web, env);

  // Git/ZIP checkouts may not preserve +x. On Windows the batch command contains
  // no interpolated path: the child process receives the checkout as its cwd.
  if (process.platform === 'win32') run('cmd.exe', ['/d','/c','gradlew.bat','assembleDebug'], android, env);
  else run('sh', ['./gradlew', 'assembleDebug'], android, env);

  const apk = join(android, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  const result = statSync(apk, { throwIfNoEntry: false });
  if (!result?.isFile() || !result.size) throw new Error(`assembleDebug did not produce a nonempty app-debug.apk: ${apk}`);
  return apk;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(`APK: ${buildAndroid(root, process.env)}`); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
