import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const provenanceRelative = 'docs/implementation/asset-provenance.json';
const generationRelative = 'docs/design/assets/art-lab/GENERATION-2026-12-29.json';
const files = [
  '.env.example',
  'scripts/verify-release-assets.mjs',
  provenanceRelative,
  generationRelative,
  'docs/design/assets/fonts',
  'apps/web/public/art',
  'apps/web/public/fonts',
];

function withFixture(run) {
  const fixture = mkdtempSync(join(tmpdir(), 'playball-release-assets-'));
  try {
    for (const relative of files) {
      const destination = join(fixture, relative);
      mkdirSync(dirname(destination), { recursive: true });
      cpSync(join(root, relative), destination, { recursive: true });
    }
    run(fixture);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

function verify(fixture) {
  return spawnSync(process.execPath, [join(fixture, 'scripts/verify-release-assets.mjs')], {
    cwd: fixture,
    encoding: 'utf8',
    // No account/DB/API environment is needed by the release verifier.
    env: {},
  });
}

function failsWith(fixture, message) {
  const result = verify(fixture);
  assert.equal(result.status, 1, 'expected verifier failure');
  assert.ok(result.stderr.includes(message), 'expected the specific asset/provenance failure');
  return result;
}

test('shipped provenance verifier passes the complete release fixture and rejects every missing or byte-tampered asset', () => {
  withFixture(fixture => {
    const baseline = verify(fixture);
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.match(baseline.stdout, /8 shipped files with size\+SHA256 provenance/);

    const provenance = JSON.parse(readFileSync(join(fixture, provenanceRelative), 'utf8'));
    assert.equal(provenance.shippedAssets.length, 8);
    for (const item of provenance.shippedAssets) {
      const target = join(fixture, item.file);
      const original = readFileSync(target);
      unlinkSync(target);
      failsWith(fixture, `missing shipped asset: ${item.file}`);
      writeFileSync(target, original);

      writeFileSync(target, Buffer.concat([original, Buffer.from([0])]));
      failsWith(fixture, `shipped asset size mismatch: ${item.file}`);
      writeFileSync(target, original);

      // Preserve size and format signature: a size-only/format-only check
      // cannot detect this one-byte substitution.
      const corrupted = Buffer.from(original);
      corrupted[corrupted.length - 1] ^= 1;
      writeFileSync(target, corrupted);
      failsWith(fixture, `shipped asset SHA256 mismatch: ${item.file}`);
      writeFileSync(target, original);
    }
    assert.equal(verify(fixture).status, 0);
  });
});

test('incomplete/duplicate provenance, generation divergence and altered original OFL are rejected', () => {
  withFixture(fixture => {
    const provenancePath = join(fixture, provenanceRelative);
    const original = readFileSync(provenancePath);
    const provenance = JSON.parse(original.toString('utf8'));
    const incomplete = structuredClone(provenance);
    incomplete.shippedAssets.pop();
    writeFileSync(provenancePath, JSON.stringify(incomplete));
    failsWith(fixture, 'shipped asset provenance count mismatch');

    const duplicate = structuredClone(provenance);
    duplicate.shippedAssets[duplicate.shippedAssets.length - 1] = duplicate.shippedAssets[0];
    writeFileSync(provenancePath, JSON.stringify(duplicate));
    failsWith(fixture, 'unexpected or duplicate shipped asset provenance path');
    writeFileSync(provenancePath, original);

    const generationPath = join(fixture, generationRelative);
    const generationOriginal = readFileSync(generationPath);
    const generation = JSON.parse(generationOriginal.toString('utf8'));
    const derivative = generation.records.flatMap(record => record.files).find(file => file.role === 'desktop');
    assert.ok(derivative);
    derivative.sha256 = '0'.repeat(64);
    writeFileSync(generationPath, JSON.stringify(generation));
    failsWith(fixture, 'generation SHA256 mismatch:');
    writeFileSync(generationPath, generationOriginal);

    const oflPath = join(fixture, 'docs/design/assets/fonts/BlackHanSans-OFL.txt');
    const originalOfl = readFileSync(oflPath);
    writeFileSync(oflPath, Buffer.concat([originalOfl, Buffer.from('\n')]));
    failsWith(fixture, 'shipped OFL differs from original: apps/web/public/fonts/BlackHanSans-OFL.txt');
    writeFileSync(oflPath, originalOfl);
    assert.equal(verify(fixture).status, 0);
  });
});

test('env example verifier failure never prints a synthetic credential', () => {
  withFixture(fixture => {
    const env = join(fixture, '.env.example');
    const fakePassword = ['not', 'real', 'fixture', '0123456789'].join('-');
    writeFileSync(env, `DATABASE_URL=postgresql://user:${fakePassword}@example.invalid/db\n`);
    const dbResult = failsWith(fixture, '.env.example looks like a live DB password (value omitted)');
    assert.ok(!dbResult.stderr.includes(fakePassword));
    // Build the detector-shaped synthetic marker in memory rather than
    // committing a credential-shaped literal to this security test.
    const fakeKey = 'AK' + 'IA' + 'A'.repeat(16);
    writeFileSync(env, `SYNTHETIC=${fakeKey}\n`);
    const keyResult = failsWith(fixture, '.env.example contains a credential-shaped literal (value omitted)');
    assert.ok(!keyResult.stderr.includes(fakeKey));
  });
});
