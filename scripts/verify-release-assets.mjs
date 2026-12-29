/** V12 release assets: original font OFL, shipped-byte provenance, env example safety. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fontsDir = join(root, 'docs', 'design', 'assets', 'fonts');

const fonts = readdirSync(fontsDir).filter(f => /\.(ttf|otf|woff2?)$/i.test(f));
assert.ok(fonts.length >= 2, 'expected shipped fonts');
for (const file of fonts) {
  const base = file.replace(/\.(ttf|otf|woff2?)$/i, '');
  const oflCandidates = [
    join(fontsDir, `${base}-OFL.txt`),
    join(fontsDir, `${base.split('-')[0]}-OFL.txt`),
    join(fontsDir, 'OFL.txt'),
  ];
  // NotoSansKR-Variable → NotoSansKR-OFL; BlackHanSans-Regular → BlackHanSans-OFL
  const stem = base.replace(/-(Variable|Regular|Bold|Medium)$/i, '');
  oflCandidates.push(join(fontsDir, `${stem}-OFL.txt`));
  assert.ok(
    oflCandidates.some(existsSync),
    `missing OFL for ${file}`,
  );
  const oflPath = oflCandidates.find(existsSync);
  const ofl = readFileSync(oflPath, 'utf8');
  assert.match(ofl, /SIL Open Font License/i, `${oflPath} not OFL`);
}

const envExample = readFileSync(join(root, '.env.example'), 'utf8');
// Placeholder user:pass (PASS, xxx, change-me) OK; reject long random-looking secrets in URLs.
const liveCred = [...envExample.matchAll(/postgres(?:ql)?:\/\/[^:\s]+:([^@\s]+)@/gi)].map(m => m[1]);
for (const pass of liveCred) {
  assert.ok(
    /^(PASS|xxx|change[-_]?me|password|YOUR_.+|<.*>)$/i.test(pass) || pass.length < 8,
    '.env.example looks like a live DB password (value omitted)',
  );
}
assert.ok(!/sk_live_|AKIA[0-9A-Z]{16}/.test(envExample), '.env.example contains a credential-shaped literal (value omitted)');

const provenance = join(root, 'docs', 'implementation', 'asset-provenance.json');
assert.ok(existsSync(provenance), 'asset-provenance.json missing');
const list = JSON.parse(readFileSync(provenance, 'utf8'));
assert.ok(Array.isArray(list.fonts) && list.fonts.length >= 2);

// Pin the expected release paths separately from the provenance entries so a
// missing or duplicated manifest record cannot silently skip a shipped file.
const artworkManifest = 'docs/design/assets/art-lab/GENERATION-2026-12-29.json';
const required = new Map();
for (const name of [
  'home-hero-2026-v1.webp',
  'home-hero-2026-v1-mobile.webp',
  'club-frontoffice-2026-v1.webp',
  'club-frontoffice-2026-v1-mobile.webp',
]) {
  required.set(`apps/web/public/art/${name}`, { kind: 'generated-webp', source: artworkManifest });
}
for (const [stem, ofl] of [
  ['BlackHanSans-Regular', 'BlackHanSans-OFL.txt'],
  ['NotoSansKR-Variable', 'NotoSansKR-OFL.txt'],
]) {
  required.set(`apps/web/public/fonts/${stem}.woff2`, {
    kind: 'font-woff2',
    source: `docs/design/assets/fonts/${stem}.ttf`,
    licenseFile: `apps/web/public/fonts/${ofl}`,
  });
  required.set(`apps/web/public/fonts/${ofl}`, {
    kind: 'font-license',
    source: `docs/design/assets/fonts/${ofl}`,
  });
}
const shippedCount = required.size;
assert.ok(Array.isArray(list.shippedAssets), 'shipped asset provenance is missing');
assert.equal(list.shippedAssets.length, shippedCount, 'shipped asset provenance count mismatch');

// The original generation manifest is independently retained. Make sure the
// derivative entries agree with it, without requiring large source PNGs in
// the checkout or modifying the generation record.
const generation = JSON.parse(readFileSync(join(root, artworkManifest), 'utf8'));
assert.ok(Array.isArray(generation.records), 'art generation records missing');
const generatedDerivatives = new Map();
for (const record of generation.records) {
  assert.ok(Array.isArray(record.files), 'art generation file list missing');
  for (const file of record.files) {
    if (file.role !== 'desktop' && file.role !== 'mobile') continue;
    assert.ok(!generatedDerivatives.has(file.name), 'duplicate art generation derivative');
    generatedDerivatives.set(file.name, file);
  }
}
assert.equal(generatedDerivatives.size, 4, 'art generation derivative count mismatch');

for (const item of list.shippedAssets) {
  assert.ok(item && typeof item.file === 'string', 'invalid shipped asset provenance entry');
  const expected = required.get(item.file);
  assert.ok(expected, 'unexpected or duplicate shipped asset provenance path');
  required.delete(item.file);
  assert.ok(item.kind === expected.kind, `shipped asset kind mismatch: ${item.file}`);
  assert.ok(item.source === expected.source, `shipped asset source mismatch: ${item.file}`);
  assert.ok(Number.isSafeInteger(item.bytes) && item.bytes > 0, `invalid expected size: ${item.file}`);
  assert.ok(typeof item.sha256 === 'string' && /^[a-f0-9]{64}$/.test(item.sha256), `invalid expected SHA256: ${item.file}`);

  const path = join(root, item.file);
  assert.ok(existsSync(path), `missing shipped asset: ${item.file}`);
  assert.ok(lstatSync(path).isFile(), `shipped asset is not a regular file: ${item.file}`);
  const bytes = readFileSync(path);
  assert.equal(bytes.length, item.bytes, `shipped asset size mismatch: ${item.file}`);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), item.sha256,
    `shipped asset SHA256 mismatch: ${item.file}`);

  if (item.kind === 'generated-webp') {
    assert.ok(bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
      `invalid WebP signature: ${item.file}`);
    const record = generatedDerivatives.get(basename(item.file));
    assert.ok(record, `missing generation derivative: ${item.file}`);
    assert.ok(item.bytes === record.bytes, `generation size mismatch: ${item.file}`);
    assert.ok(item.sha256 === record.sha256, `generation SHA256 mismatch: ${item.file}`);
  } else if (item.kind === 'font-woff2') {
    assert.ok(bytes.toString('ascii', 0, 4) === 'wOF2', `invalid WOFF2 signature: ${item.file}`);
    assert.ok(item.licenseFile === expected.licenseFile, `font license reference mismatch: ${item.file}`);
    assert.ok(list.fonts.some(f => f.file === item.source && f.licenseFile ===
      `docs/design/assets/fonts/${basename(expected.licenseFile)}`),
    `original font provenance missing: ${item.file}`);
  } else {
    assert.ok(item.license === 'OFL-1.1', `font license type mismatch: ${item.file}`);
    assert.ok(bytes.equals(readFileSync(join(root, expected.source))), `shipped OFL differs from original: ${item.file}`);
    assert.ok(/SIL Open Font License/i.test(bytes.toString('utf8')), `shipped OFL text invalid: ${item.file}`);
  }
}
assert.equal(required.size, 0, 'missing required shipped asset provenance');
console.log(`PASS: release assets — ${fonts.length} original fonts with OFL, ${shippedCount} shipped files with size+SHA256 provenance.`);
