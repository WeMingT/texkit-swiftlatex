#!/usr/bin/env node
// assetConcat joins the eight lowercase SHA-256 strings in asset order.
// buildConfigHash hashes sorted "path\tsha256\n" lines for toolchain.lock.json,
// docker/builder.Dockerfile, docker/requirements.txt and every file below
// config/xetex/ and patches/xetex/. fingerprint is SHA-256 of the ASCII
// concatenation assetConcat + coreFingerprint + buildConfigHash.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const definitions = [
  ['xetex.worker.js', 'worker'], ['xetex.wasm', 'wasm'],
  ['xelatex.fmt.gz', 'fmt'], ['texfiles-xetex.tar.gz', 'texfiles'],
  ['fonts-zh-hans.tar.gz', 'fonts', 'zh-Hans'],
  ['fonts-zh-hant.tar.gz', 'fonts', 'zh-Hant'],
  ['fonts-ja.tar.gz', 'fonts', 'ja'], ['fonts-ko.tar.gz', 'fonts', 'ko'],
];
function fixture() {
  return definitions.map(([name, role, language], i) => ({ name, role,
    ...(language ? { language } : {}), sha256: hash(name), bytes: i + 1 }));
}
function makeManifest(assets, coreFingerprint, buildConfigHash, measured = assets) {
  assert.equal(assets.length, 8, 'expected eight assets');
  assert.equal(measured.length, 8, 'expected eight assets on disk');
  assert.match(coreFingerprint, /^[0-9a-f]{64}$/);
  assert.match(buildConfigHash, /^[0-9a-f]{64}$/);
  for (let i = 0; i < definitions.length; i++) {
    const [name, role, language] = definitions[i], asset = assets[i];
    assert.equal(asset.name, name, `asset order at ${i + 1}`);
    assert.equal(asset.role, role);
    assert.equal(asset.language, language);
    assert.deepEqual(Object.keys(asset), ['name', 'role', ...(language ? ['language'] : []), 'sha256', 'bytes']);
    assert.match(asset.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isSafeInteger(asset.bytes) && asset.bytes > 0, `invalid bytes: ${name}`);
    assert.equal(asset.name, measured[i].name, `measured asset order at ${i + 1}`);
    assert.equal(asset.bytes, measured[i].bytes, `bytes mismatch: ${name}`);
    assert.equal(asset.sha256, measured[i].sha256, `hash mismatch: ${name}`);
  }
  const baseBytes = assets.slice(0, 4).reduce((sum, asset) => sum + asset.bytes, 0);
  assert.ok(baseBytes <= 20971520, `base assets budget: ${baseBytes} > 20971520 bytes`);
  for (const asset of assets.slice(4)) {
    assert.ok(asset.bytes <= 16777216, `font package budget: ${asset.name}: ${asset.bytes} > 16777216 bytes`);
  }
  return { engineVersion: 'xetex-cjk-v1',
    fingerprint: hash(assets.map(asset => asset.sha256).join('') + coreFingerprint + buildConfigHash),
    coreFingerprint, baseUrl: 'https://github.com/WeMingT/texkit-swiftlatex/releases/download/cjk-v1/', assets };
}

async function configFiles(directory) {
  const files = [];
  for (const entry of await readdir(resolve(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) files.push(...await configFiles(path));
    else {
      assert.ok(entry.isFile(), `build configuration must be a regular file: ${path}`);
      files.push(path);
    }
  }
  return files;
}

async function generate() {
  execFileSync(process.env.TEXKIT_PYTHON ?? 'python3',
    [resolve(root, 'tests/xetex/test_core_inputs.py'), '--verify-engine-v2']);
  const paths = ['toolchain.lock.json', 'docker/builder.Dockerfile', 'docker/requirements.txt',
    ...await configFiles('config/xetex'), ...await configFiles('patches/xetex')].sort();
  const config = (await Promise.all(paths.map(async path =>
    `${path}\t${hash(await readFile(resolve(root, path)))}\n`))).join('');
  const assets = await Promise.all(definitions.map(async ([name, role, language]) => {
    const bytes = await readFile(resolve(root, 'build/cjk', name));
    return { name, role, ...(language ? { language } : {}), sha256: hash(bytes), bytes: bytes.length };
  }));
  const lock = JSON.parse(await readFile(resolve(root, 'toolchain.lock.json'), 'utf8'));
  const manifest = makeManifest(assets, lock.engineV2Fingerprint, hash(config));
  await mkdir(resolve(root, 'build/cjk'), { recursive: true });
  await writeFile(resolve(root, 'build/cjk/cjk-manifest.json'), JSON.stringify(manifest, null, '\t') + '\n');
  console.log(`PASS manifest: ${manifest.fingerprint}`);
  console.log(`Base assets: ${assets.slice(0, 4).reduce((sum, a) => sum + a.bytes, 0)} / 20971520 bytes`);
  for (const asset of assets.slice(4)) console.log(`${asset.name}: ${asset.bytes} / 16777216 bytes`);
}
function selfTestCase(id) {
  const measured = fixture(), assets = structuredClone(measured);
  if (id === 'missing') assets.pop();
  else if (id === 'order') [assets[0], assets[1]] = [assets[1], assets[0]];
  else if (id === 'bytes') assets[0].bytes++;
  else if (id === 'base-budget') {
    assets[0].bytes = measured[0].bytes = 20971512;
  } else if (id === 'font-budget') {
    assets[4].bytes = measured[4].bytes = 16777217;
  } else throw new Error(`unknown self-test case: ${id}`);
  makeManifest(assets, 'b'.repeat(64), 'c'.repeat(64), measured);
}
function selfTest() {
  const m = makeManifest(fixture(), 'b'.repeat(64), 'c'.repeat(64));
  assert.equal(m.fingerprint, '7b816b33596b51e9b0619b599c07171138cbee6087748470200db212d4970ce6');
  for (const [id, message] of [['missing', /eight assets/], ['order', /asset order/],
    ['bytes', /bytes mismatch/], ['base-budget', /base assets budget/],
    ['font-budget', /font package budget/]]) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--self-test-case', id], { encoding: 'utf8' });
    assert.equal(r.status, 1, id);
    assert.match(r.stderr, message, id);
    console.log(`PASS ${id}: exit 1`);
  }
  console.log('PASS fixed fingerprint and manifest self-tests');
}
try {
  if (process.argv[2] === '--self-test') selfTest();
  else if (process.argv[2] === '--self-test-case') selfTestCase(process.argv[3]);
  else {
    assert.equal(process.argv.length, 2, 'usage: make-cjk-manifest.mjs [--self-test]');
    await generate();
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
