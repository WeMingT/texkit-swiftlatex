import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { PRODUCER_FILES, writeRawOutput } from "./matrix-produce.mjs";

const module = () => import("./matrix-cache.mjs");
const execute = promisify(execFile);
const root = fileURLToPath(new URL("../../", import.meta.url));
const c = { id: "fixture", languages: ["zh-Hans"], main: "zh-Hans", env: {}, expect: { status: "ok" } };
const sessionFiles = ["custom/xetex.js", "custom/xetex.wasm", "custom/xelatex.fmt",
  "build/xetex/texmf-view/tex/fixture.tex", "build/xetex/texmf-view/fonts/map/pdftex.map",
  "build/xetex/map-sources/pdftex.map", "build/xetex/fonts/zh-Hans/font.otf",
  "config/xetex/texmf.cnf", "config/xetex/fonts.conf"];
const commonFiles = ["src/engine-v2/pdftocairo.js", "scripts/in-builder.sh",
  "scripts/build-resources.py", "tests/xetex/matrix-cache.mjs", "tests/xetex/input-digest.mjs", "tests/xetex/test_core_inputs.py"];
const workerFiles = ["xetex.worker.js", "xetex.wasm", "xelatex.fmt.gz", "texfiles-xetex.tar.gz",
  "fonts-zh-hans.tar.gz", "fonts-zh-hant.tar.gz", "fonts-ja.tar.gz", "fonts-ko.tar.gz"].map(name => "build/cjk/" + name)
  .concat("src/engine-v2/texfiles.tar.gz");

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), "matrix-cache-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
async function fixture(t) {
  const directory = await temporary(t);
  for (const path of new Set([...PRODUCER_FILES, ...sessionFiles, ...workerFiles, ...commonFiles])) {
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await writeFile(join(directory, path), "original " + path);
  }
  return directory;
}
const raw = { result: { status: "ok", log: "raw log", dvipdfmxStderr: "", pdf: new Uint8Array([37, 80, 68, 70]), xdv: 7 },
  inspection: { pages: 1, text: "fixture" }, svg: { rc: 0, svg: "<svg><path/></svg>" } };
async function rawDirectory(t, key) {
  const directory = await temporary(t);
  await writeRawOutput(directory, raw);
  await writeFile(join(directory, "main.tex"), "fixture source");
  await writeFile(join(directory, "input-key.json"), JSON.stringify({ schemaVersion: 1, key }));
  // Judgement is deliberately excluded from the entry.
  await writeFile(join(directory, "result.json"), JSON.stringify({ passed: true }));
  return directory;
}

test("each producer and case input changes the key; expectations do not", async t => {
  const { keyParts, cacheKey } = await module(), directory = await fixture(t);
  const args = { root: directory, engineKind: "session", reset: "A", c, source: "fixture source", runInputs: { fixed: "input" } };
  const baseline = cacheKey(await keyParts(args));
  for (const path of PRODUCER_FILES) {
    const original = await readFile(join(directory, path));
    await writeFile(join(directory, path), "changed");
    assert.notEqual(cacheKey(await keyParts(args)), baseline, path);
    await writeFile(join(directory, path), original);
  }
  for (const change of [{ engineKind: "worker" }, { reset: "B" }, { source: "changed" },
    { runInputs: { fixed: "changed" } }, { c: { ...c, id: "other" } },
    { c: { ...c, languages: ["ja"], main: "ja" } }, { c: { ...c, main: "ja" } },
    { c: { ...c, env: { TEXINPUTS: "changed" } } }])
    assert.notEqual(cacheKey(await keyParts({ ...args, ...change })), baseline);
  assert.equal(cacheKey(await keyParts({ ...args, c: { ...c, expect: { status: "tex-error" } } })), baseline);
  assert.equal(cacheKey({ b: 2, a: { d: 4, c: 3 } }), cacheKey({ a: { c: 3, d: 4 }, b: 2 }));
});

for (const engineKind of ["session", "worker"]) {
  test(`${engineKind} hashes every actual runtime input after view preparation`, async t => {
    const { collectRunInputs, cacheKey } = await module(), directory = await fixture(t);
    const args = { root: directory, engineKind, engineDirectory: join(directory, "custom"), scheduling: "calls-v1" };
    const baseline = cacheKey(await collectRunInputs(args));
    for (const path of [...commonFiles, ...(engineKind === "session" ? sessionFiles : workerFiles)]) {
      const original = await readFile(join(directory, path));
      await writeFile(join(directory, path), "changed");
      assert.notEqual(cacheKey(await collectRunInputs(args)), baseline, path);
      await writeFile(join(directory, path), original);
    }
    assert.notEqual(cacheKey(await collectRunInputs({ ...args, scheduling: "calls-v2" })), baseline);
    const before = process.env.SOURCE_DATE_EPOCH;
    try {
      process.env.SOURCE_DATE_EPOCH = "123";
      assert.notEqual(cacheKey(await collectRunInputs(args)), baseline);
    } finally { if (before === undefined) delete process.env.SOURCE_DATE_EPOCH; else process.env.SOURCE_DATE_EPOCH = before; }
  });
}

test("toolchain fields each participate and host or unknown identity is refused", async t => {
  const { collectRunInputs, keyParts, cacheKey } = await module(), directory = await fixture(t);
  const args = { root: directory, engineKind: "session", engineDirectory: join(directory, "custom"), scheduling: "calls-v1" };
  const inputs = await collectRunInputs(args);
  const baseline = cacheKey(await keyParts({ ...args, reset: "A", c, source: "source", runInputs: inputs }));
  for (const field of ["image", "node", "python", "environment", "nodeOptions", "execArgv", "platform", "arch"]) {
    const changed = structuredClone(inputs);
    changed.toolchain[field] = "different";
    assert.notEqual(cacheKey(await keyParts({ ...args, reset: "A", c, source: "source", runInputs: changed })), baseline, field);
  }
  const old = process.env.TEXKIT_BUILDER_IMAGE_ID;
  try {
    delete process.env.TEXKIT_BUILDER_IMAGE_ID;
    await assert.rejects(collectRunInputs(args), /toolchain|image.*identity/i);
    process.env.TEXKIT_BUILDER_IMAGE_ID = "host";
    await assert.rejects(collectRunInputs(args), /toolchain|image.*identity/i);
  } finally { if (old === undefined) delete process.env.TEXKIT_BUILDER_IMAGE_ID; else process.env.TEXKIT_BUILDER_IMAGE_ID = old; }
});

test("put and get preserve raw bytes and exclude judgement", async t => {
  const { openCache } = await module(), directory = await temporary(t), key = "a".repeat(64);
  const cache = await openCache(directory, { maxBytes: 100000 });
  assert.equal(await cache.get(key), null);
  await cache.put(key, await rawDirectory(t, key));
  assert.deepEqual(await cache.get(key), raw);
  assert.ok(!(await readdir(join(directory, "aa", key))).includes("result.json"));
  const entry = JSON.parse(await readFile(join(directory, "aa", key, "entry.json")));
  assert.equal(entry.key, key);
  assert.equal(entry.files["main.pdf"].bytes, 4);
  assert.match(entry.files["main.pdf"].sha256, /^[0-9a-f]{64}$/);
});

test("partial, incomplete and same-length corrupted entries are misses", async t => {
  const { openCache } = await module(), directory = await temporary(t), key = "b".repeat(64);
  const cache = await openCache(directory, { maxBytes: 100000 });
  await mkdir(join(directory, "bb", ".tmp-partial"), { recursive: true });
  assert.equal(await cache.get(key), null);
  for (const name of ["entry.json", "input-key.json", "main.tex", "raw-result.json", "main.log", "xdvipdfmx.stderr", "main.pdf", "main.svg", "inspection.json"]) {
    await cache.put(key, await rawDirectory(t, key));
    const path = join(directory, "bb", key, name), bytes = await readFile(path);
    if (bytes.length) { const changed = Buffer.from(bytes); changed[0] ^= 1; await writeFile(path, changed); }
    else await rm(path);
    assert.equal(await cache.get(key), null, name);
    await cache.put(key, await rawDirectory(t, key));
    await rm(path);
    assert.equal(await cache.get(key), null, "missing " + name);
  }
});

test("concurrent publishers retain one complete entry", async t => {
  const { openCache } = await module(), directory = await temporary(t), key = "c".repeat(64);
  const a = await openCache(directory, { maxBytes: 100000 }), b = await openCache(directory, { maxBytes: 100000 });
  const source = await rawDirectory(t, key);
  await Promise.all([a.put(key, source), b.put(key, source), a.put(key, source)]);
  assert.deepEqual(await b.get(key), raw);
  assert.deepEqual(await readdir(join(directory, "cc")), [key]);
});

test("eviction refreshes hits and removes least recently used plus orphaned entries", async t => {
  const { openCache } = await module(), directory = await temporary(t), a = "d".repeat(64), b = "e".repeat(64);
  const cache = await openCache(directory, { maxBytes: 100000 });
  for (const key of [a, b]) await cache.put(key, await rawDirectory(t, key));
  const entry = JSON.parse(await readFile(join(directory, "dd", a, "entry.json")));
  const entryBytes = Object.values(entry.files).reduce((sum, file) => sum + file.bytes, 0)
    + (await readFile(join(directory, "dd", a, "entry.json"))).length;
  await utimes(join(directory, "dd", a), 1, 1);
  await utimes(join(directory, "ee", b), 2, 2);
  await cache.get(a);
  await mkdir(join(directory, "dd", ".tmp-orphan"));
  await mkdir(join(directory, "ff", "f".repeat(64)), { recursive: true });
  const limited = await openCache(directory, { maxBytes: entryBytes });
  await limited.evict();
  assert.deepEqual(await limited.get(a), raw);
  assert.equal(await limited.get(b), null);
  assert.ok(!(await readdir(join(directory, "dd"))).includes(".tmp-orphan"));
  assert.deepEqual(await readdir(join(directory, "ff")), []);
});

for (const flag of ["CI", "GITHUB_ACTIONS"]) {
  for (const option of ["--cache", "--judge-only"]) {
    test(`${flag} refuses ${option} before inspecting outputs or assets`, async t => {
      const output = await temporary(t);
      await assert.rejects(execute(process.execPath, [join(root, "tests/xetex/matrix.mjs"), option,
        ...(option === "--cache" ? [join(output, "cache")] : []), "--out", join(output, "out")],
      { env: { ...process.env, [flag]: "true" } }), error => error.code === 1 && /(?:cache|judge-only).*CI/i.test(error.stderr));
      assert.deepEqual(await readdir(output), []);
    });
  }
  test(`${flag} refuses a wrapper cache mount before creating it`, async t => {
    const directory = await temporary(t);
    await assert.rejects(execute("bash", [join(root, "scripts/in-builder.sh"), "--network", "none", "--cache",
      join(directory, "cache"), "--", "true"], { env: { ...process.env, [flag]: "true" } }),
    error => error.code === 1 && /cache.*CI/i.test(error.stderr));
    assert.deepEqual(await readdir(directory), []);
  });
}

test("judge provenance rejects changed production keys", async t => {
  const { validateJudgeInputs } = await import("./matrix.mjs"), directory = await temporary(t);
  const item = { id: "fixture", source: "source", key: "a".repeat(64) };
  await writeFile(join(directory, "main.tex"), item.source);
  await writeFile(join(directory, "input-key.json"), JSON.stringify({ schemaVersion: 1, key: item.key }));
  const scope = { schemaVersion: 1, complete: true, engine: "session", reset: "A", cases: [item] };
  await validateJudgeInputs(scope, scope, () => directory);
  await assert.rejects(validateJudgeInputs(scope, { ...scope, cases: [{ ...item, key: "b".repeat(64) }] }, () => directory), /input key|production key/i);
  await writeFile(join(directory, "input-key.json"), JSON.stringify({ schemaVersion: 1, key: "b".repeat(64) }));
  await assert.rejects(validateJudgeInputs(scope, scope, () => directory), /input key|production key/i);
});
