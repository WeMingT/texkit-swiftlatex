import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { CASES } from "./cases.mjs";
import * as matrix from "./matrix.mjs";
import * as runtime from "./runtime.mjs";
import { startWorker } from "./worker-host.mjs";
import { Worker } from "node:worker_threads";
import { performance } from "node:perf_hooks";
import { once } from "node:events";

const cases = [...CASES, ...await matrix.coreCorpusCases()];
const ids = cases.map(c => c.id);
for (const count of [2, 3]) {
  test(`partition covers every case once with ${count} shards`, () => {
    const pieces = matrix.partitionCases(cases, count);
    assert.equal(pieces.length, count);
    assert.deepEqual(pieces.flat().sort(), [...ids].sort());
    for (const piece of pieces)
      assert.deepEqual(piece, ids.filter(id => piece.includes(id)));
  });
  test(`partition keeps marker dependencies with ${count} shards`, () => {
    const pieces = matrix.partitionCases(cases, count);
    const dependencies = cases.filter(c => c.expect.markerSameAs);
    assert.equal(dependencies.length, 9);
    for (const c of dependencies) {
      const piece = pieces.find(p => p.includes(c.id));
      assert.ok(piece.indexOf(c.expect.markerSameAs.caseId) >= 0);
      assert.ok(piece.indexOf(c.expect.markerSameAs.caseId) < piece.indexOf(c.id));
    }
  });
}
test("partition is deterministic and one shard preserves the full order", () => {
  assert.deepEqual(matrix.partitionCases(cases, 3), matrix.partitionCases(cases, 3));
  assert.deepEqual(matrix.partitionCases(cases, 1), [ids]);
  assert.deepEqual(matrix.partitionCases([{id: "a", expect: {}},
    {id: "b", expect: {markerSameAs: {caseId: "a"}}}], 3), [["a", "b"]]);
});
test("shard selection respects the supplied resource limits", () => {
  for (const [maximum, automatic] of [[1, 1], [2, 2], [4, 3], [8, 7]]) {
    assert.equal(matrix.resolveShardCount("auto", maximum, automatic), automatic);
    assert.equal(matrix.resolveShardCount("1", maximum, automatic), 1);
    assert.equal(matrix.resolveShardCount(String(maximum), maximum, automatic), maximum);
    for (const invalid of ["0", "-1", "x", "1.5", String(maximum + 1)])
      assert.throws(() => matrix.resolveShardCount(invalid, maximum, automatic));
  }
});
test("merge rejects missing, unexpected or duplicate ids", () => {
  assert.deepEqual(matrix.mergeShardRecords(["a", "b"], [[{id: "b"}], [{id: "a"}]]), [{id: "a"}, {id: "b"}]);
  for (const records of [[[{id: "a"}]], [[{id: "a"}, {id: "a"}]],
    [[{id: "a"}, {id: "b"}, {id: "c"}]]])
    assert.throws(() => matrix.mergeShardRecords(["a", "b"], records));
});
test("an abnormal shard cannot leave an old summary looking current", async t => {
  const out = await mkdtemp(resolve(tmpdir(), "matrix-child-"));
  t.after(() => rm(out, {recursive: true, force: true}));
  await writeFile(resolve(out, "summary.json"), '{"passed":true}\n');
  await assert.rejects(matrix.runShardProcesses(out, [
    [process.execPath, "-e", "process.exit(7)"],
    [process.execPath, "-e", "process.exit(0)"],
  ]), /shard/);
  await assert.rejects(access(resolve(out, "summary.json")));
  await access(resolve(out, ".shards"));
});

async function pair(t) {
  const root = await mkdtemp(resolve(tmpdir(), "matrix-compare-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const paths = [resolve(root, "a"), resolve(root, "b")];
  const record = {id: "example", passed: true, result: {status: "ok", compileMs: 1, resetMs: 2}};
  for (const path of paths) {
    await mkdir(resolve(path, "example"), {recursive: true});
    for (const name of ["main.tex", "main.log", "xdvipdfmx.stderr", "main.pdf", "main.svg", "inspection.json"])
      await writeFile(resolve(path, "example", name), name);
    await writeFile(resolve(path, "example/result.json"), JSON.stringify(record));
    await writeFile(resolve(path, "summary.json"), JSON.stringify({engine: "session", reset: "A", cases: [record]}));
  }
  return paths;
}
function compare(paths) {
  return spawnSync(process.execPath, [resolve("tests/xetex/compare-matrix.mjs"), ...paths], {encoding: "utf8"});
}
test("compare ignores only the two known millisecond fields", async t => {
  const paths = await pair(t);
  const record = JSON.parse(await readFile(resolve(paths[1], "example/result.json")));
  record.result.compileMs = 100; record.result.resetMs = 50;
  await writeFile(resolve(paths[1], "example/result.json"), JSON.stringify(record));
  await writeFile(resolve(paths[1], "summary.json"), JSON.stringify({engine: "session", reset: "A", cases: [record]}));
  const good = compare(paths);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /IDENTICAL 1 cases/);
  record.result.extraMs = 99;
  await writeFile(resolve(paths[1], "example/result.json"), JSON.stringify(record));
  assert.equal(compare(paths).status, 1);
});
test("compare reports a changed PDF byte", async t => {
  const paths = await pair(t);
  await writeFile(resolve(paths[1], "example/main.pdf"), "main.pdg");
  const result = compare(paths);
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /main.pdf/);
});
test("successful cases require output files on both sides", async t => {
  const paths = await pair(t);
  for (const path of paths) await rm(resolve(path, "example/main.pdf"));
  assert.equal(compare(paths).status, 1);
});
test("matching negative cases may both omit rendered output", async t => {
  const paths = await pair(t);
  for (const path of paths) {
    const record = {id: "example", passed: true, result: {status: "tex-error"}};
    for (const name of ["main.pdf", "main.svg", "inspection.json"]) await rm(resolve(path, "example", name));
    await writeFile(resolve(path, "example/result.json"), JSON.stringify(record));
    await writeFile(resolve(path, "summary.json"), JSON.stringify({engine: "session", reset: "A", cases: [record]}));
  }
  const result = compare(paths);
  assert.equal(result.status, 0, result.stderr);
});
test("compare refuses empty or duplicate case sets", async t => {
  const paths = await pair(t);
  for (const path of paths) await writeFile(resolve(path, "summary.json"), '{"cases":[]}');
  assert.equal(compare(paths).status, 1);
  for (const path of paths) await writeFile(resolve(path, "summary.json"), '{"cases":[{"id":"example"},{"id":"example"}]}');
  assert.equal(compare(paths).status, 1);
});

async function openedPair(t, left, right, extra = {}) {
  const paths = await pair(t);
  for (const [index, opened] of [left, right].entries()) {
    const path = resolve(paths[index], "example/result.json");
    const record = JSON.parse(await readFile(path));
    record.result.opened = opened;
    Object.assign(record.result, extra[index] ?? {});
    await writeFile(path, JSON.stringify(record));
  }
  return paths;
}
const cachePath = suffix => `/tmp/fc-cache/24e684a14019a4e79a836b8d095f00a7-le32d8.cache-9.TMP-${suffix}`;
test("compare normalizes only six-character temporary suffixes in opened lists", async t => {
  const paths = await openedPair(t,
    {xetex: [cachePath("ENBjLE"), "/texlive/texmf-dist/example.sty"], xdvipdfmx: ["/tmp/dvipdfmx.LngOJM"]},
    {xetex: [cachePath("bjMIlJ"), "/texlive/texmf-dist/example.sty"], xdvipdfmx: ["/tmp/dvipdfmx.jbCMnF"]});
  const result = compare(paths);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /IDENTICAL 1 cases/);
  assert.match(result.stdout, /NORMALIZED temporary paths: left=2 right=2/);
});
test("temporary path normalization preserves hashes, directories and prefixes", async t => {
  for (const changed of [cachePath("ABCDEF").replace("24e684", "14e684"),
    cachePath("ABCDEF").replace("/tmp/fc-cache/", "/tmp/other/"),
    cachePath("ABCDEF").replace("le32d8", "le32d9"),
    "/tmp/dvipdfmx-other.ABCDEF", "/other/dvipdfmx.ABCDEF"]) {
    const original = changed.includes("cache-") ? cachePath("UVWXYZ") : "/tmp/dvipdfmx.UVWXYZ";
    const paths = await openedPair(t, {xetex: [original], xdvipdfmx: []}, {xetex: [changed], xdvipdfmx: []});
    assert.equal(compare(paths).status, 1, changed);
  }
});
test("temporary path normalization preserves list lengths and order", async t => {
  const original = {xetex: [cachePath("UVWXYZ"), "/texlive/one.sty"], xdvipdfmx: []};
  for (const changed of [[cachePath("ABCDEF")], [cachePath("ABCDEF"), "/texlive/one.sty", "/texlive/two.sty"],
    ["/texlive/one.sty", cachePath("ABCDEF")]]) {
    const paths = await openedPair(t, original, {xetex: changed, xdvipdfmx: []});
    assert.equal(compare(paths).status, 1);
  }
});
test("temporary suffix lengths other than six remain significant", async t => {
  for (const [left, right] of [["ABCDE", "UVWXY"], ["ABCDEFG", "UVWXYZA"], ["ABCDEF", "UVWXY"], ["ABCDE!", "UVWXY?"]]) {
    const paths = await openedPair(t, {xetex: [cachePath(left)], xdvipdfmx: [`/tmp/dvipdfmx.${left}`]},
      {xetex: [cachePath(right)], xdvipdfmx: [`/tmp/dvipdfmx.${right}`]});
    assert.equal(compare(paths).status, 1);
  }
});
test("temporary path normalization leaves other record fields and raw files unchanged", async t => {
  const paths = await openedPair(t, {xetex: [cachePath("ABCDEF")], xdvipdfmx: []},
    {xetex: [cachePath("UVWXYZ")], xdvipdfmx: []},
    [{log: "/tmp/dvipdfmx.ABCDEF"}, {log: "/tmp/dvipdfmx.UVWXYZ"}]);
  assert.equal(compare(paths).status, 1);
  for (const path of paths) {
    const file = resolve(path, "example/result.json");
    const record = JSON.parse(await readFile(file));
    delete record.result.log;
    await writeFile(file, JSON.stringify(record));
  }
  await writeFile(resolve(paths[0], "example/main.log"), "/tmp/dvipdfmx.ABCDEF");
  await writeFile(resolve(paths[1], "example/main.log"), "/tmp/dvipdfmx.UVWXYZ");
  assert.equal(compare(paths).status, 1);
});
test("temporary path normalization is confined to individual result files", async t => {
  const paths = await openedPair(t, {xetex: [cachePath("ABCDEF")], xdvipdfmx: []},
    {xetex: [cachePath("UVWXYZ")], xdvipdfmx: []});
  for (const [index, path] of paths.entries()) {
    const summary = JSON.parse(await readFile(resolve(path, "summary.json")));
    summary.cases[0].result.opened = {xetex: [cachePath(index ? "UVWXYZ" : "ABCDEF")], xdvipdfmx: []};
    await writeFile(resolve(path, "summary.json"), JSON.stringify(summary));
  }
  const result = compare(paths);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DIFFERENT summary.json/);
});

test("compile clocks restart the same advancing sequence", async () => {
  assert.equal(typeof runtime.createCompileClock, "function");
  const clock = runtime.createCompileClock();
  const original = Date.now;
  const observe = () => clock.run(() => [Date.now(), Date.now(), Date.now()]);
  clock.reset();
  assert.deepEqual(observe(), [1735689600000, 1735689600001, 1735689600002]);
  await new Promise(resolve => setTimeout(resolve, 10));
  clock.reset();
  assert.deepEqual(observe(), [1735689600000, 1735689600001, 1735689600002]);
  assert.equal(Date.now, original);
  assert.throws(() => clock.run(() => {throw new Error("compile failed");}), /compile failed/);
  assert.equal(Date.now, original);
});

test("compile wall clocks preserve real monotonic timing", async () => {
  assert.equal(typeof runtime.createCompileClock, "function");
  const clock = runtime.createCompileClock();
  const before = performance.now();
  clock.run(() => Date.now());
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(clock.run(() => performance.now()) - before >= 10);
});

async function clockAsset(t) {
  const directory = await mkdtemp(resolve(tmpdir(), "wasm-clock-"));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const text = value => [value.length, ...Buffer.from(value)];
  const section = (id, bytes) => [id, bytes.length, ...bytes];
  const wasm = [0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, [2, 96, 0, 1, 124, 96, 2, 127, 127, 1, 124]),
    ...section(2, [1, ...text("a"), ...text("k"), 0, 0]),
    ...section(3, [1, 1]), ...section(5, [1, 0, 1]),
    ...section(7, [3, ...text("now"), 0, 0, ...text("main"), 0, 1, ...text("memory"), 2, 0]),
    ...section(10, [1, 4, 0, 16, 0, 11])];
  const path = resolve(directory, "clock-worker.cjs");
  await writeFile(path, `const {parentPort} = require("node:worker_threads");
if (!globalThis.self) {
  globalThis.self = globalThis;
  globalThis.postMessage = value => parentPort.postMessage(value);
  parentPort.on("message", data => self.onmessage({data}));
}
function factory(wasmExports) { const _main = wasmExports["main"]; return _main; }
module.exports = factory;
let instance;
self.onmessage = async ({data}) => {
  if (data.type === "init") {
    instance = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(${JSON.stringify(wasm)})),
      {a: {k: () => Date.now()}});
    const bytes = new Uint8Array(instance.exports.memory.buffer);
    bytes.set(Buffer.from("/texkit/xetex\\0"), 16); bytes.set(Buffer.from("xelatex\\0"), 64);
    new Uint32Array(bytes.buffer).set([16, 64]);
    postMessage({type: "ready"});
  } else {
    const before = performance.now();
    const values = [factory(instance.exports)(2, 0), instance.exports.now(), instance.exports.now()];
    await new Promise(resolve => setTimeout(resolve, 20));
    postMessage({type: "result", id: data.id, values, elapsed: performance.now() - before, ordinaryWall: Date.now()});
  }
};\n`);
  return path;
}

test("worker harness clocks restart per compile without changing ordinary clocks", async t => {
  const path = await clockAsset(t);
  const worker = startWorker(path);
  t.after(() => worker.terminate());
  worker.post({type: "init"}); await worker.next("ready");
  for (const id of ["first", "second"]) {
    const before = Date.now();
    worker.post({type: "compile", id});
    const result = await worker.next("result");
    assert.deepEqual(result.values, [1735689600000, 1735689600001, 1735689600002]);
    assert.ok(result.elapsed >= 10);
    assert.ok(result.ordinaryWall >= before && result.ordinaryWall <= Date.now());
  }
});

test("direct worker assets retain their real wall clock", async t => {
  const path = await clockAsset(t);
  const worker = new Worker(path);
  t.after(() => worker.terminate());
  worker.postMessage({type: "init"}); await once(worker, "message");
  const before = Date.now();
  worker.postMessage({type: "compile", id: "direct"});
  const [result] = await once(worker, "message");
  assert.ok(result.values.every(value => value >= before && value <= Date.now()));
  assert.ok(result.elapsed >= 10);
});
