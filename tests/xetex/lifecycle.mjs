import assert from "node:assert/strict";
import { PYTHON } from "./python.mjs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { CASES } from "./cases.mjs";
import { assembleXetexDocument, GUARD } from "./header.mjs";
import { loadEngine, createSession, loadFontPack } from "./runtime.mjs";
import { probeClosure } from "./access.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(root, "build/xetex/lifecycle-out");
const file = fileURLToPath(import.meta.url);
const exec = promisify(execFile);
const hash = (pdf) => createHash("sha256").update(pdf).digest("hex");
const base = CASES.find((c) => c.id === "base-zh");
const ko = CASES.find((c) => c.id === "base-ko");
const missing = CASES.find((c) => c.id === "missing-glyph-outside");
const jp = { ...base, blockPreamble: GUARD + String.raw`\setCJKmainfont{Noto Sans CJK JP}`,
  languages: ["zh-Hans", "ja"] };
const hidden = ["Noto Sans CJK JP", "[NotoSansCJKjp-Regular.otf]",
  "[/texkit-fonts/ja/NotoSansCJKjp-Regular.otf]"].map((name) => ({ ...base,
  body: String.raw`\font\x="${name}" at 10pt \tikz\node{\x \char"4E2D};` }));
const capSource = String.raw`\documentclass{standalone}
\begin{document}
\newcount\sizecount\sizecount=1
\loop\font\x="[/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf]" at \the\sizecount pt
\advance\sizecount by 1\ifnum\sizecount<4001\repeat
A
\end{document}
`;

function verify(r, status = "ok") {
  assert.equal(r.status, status, r.log + r.dvipdfmxStderr);
  assert.ok(r.peakMemoryBytes <= 268435456);
  for (const counts of r.streamCounts) assert.equal(counts.afterCleanup, counts.before,
    `${counts.applet} leaked a stream`);
  if (status === "ok") { assert.ok(r.pdf?.length); assert.equal(r.streamCounts.length, 2); }
}

async function memfsProvider() {
  const closure = JSON.parse(await readFile(resolve(out, "closure.json"), "utf8"));
  return { kind: "memfs", files: new Map(await Promise.all(closure.all.files.map(async (path) =>
    [path, await readFile(resolve(root, "build/xetex/texmf-view", path))]))) };
}

async function session(engine, fmt, provider, reset, languages = ["zh-Hans"]) {
  const s = createSession(engine, { reset, fmt, texmf: provider });
  for (const language of languages) s.addFontPack(language, await loadFontPack(language));
  return s;
}

async function compile(s, c) {
  return s.compile({ source: assembleXetexDocument(c), main: c.main, languages: c.languages, env: c.env });
}

function observeStack(engine) {
  const key = engine.factory.toString().match(
    /_emscripten_stack_get_current\s*=\s*wasmExports\["([^"]+)"\]/)?.[1];
  assert.ok(key, "stack pointer export must be present in the loader");
  let latest;
  const factory = async (options) => {
    let exports;
    const instantiateWasm = options.instantiateWasm;
    const mod = await engine.factory({ ...options, instantiateWasm(imports, receive) {
      return instantiateWasm(imports, (instance, module) => {
        exports = instance.exports;
        receive(instance, module);
      });
    } });
    assert.equal(typeof exports[key], "function");
    latest = { initial: exports[key](), read: exports[key] };
    return mod;
  };
  factory.toString = () => engine.factory.toString();
  return { engine: { ...engine, factory }, read() {
    assert.ok(latest, "an instance must have been initialized");
    return { initial: latest.initial, current: latest.read() };
  } };
}

function verifyStack(sample) {
  assert.equal(sample.current, sample.initial, "A reset must restore the wasm stack pointer");
}

async function stackRestore(engine, fmt, provider, record) {
  const coldSession = await session(engine, fmt, provider, "A");
  let cold;
  try { const result = await compile(coldSession, base); verify(result); cold = hash(result.pdf); }
  finally { coldSession.close(); }
  const observed = observeStack(engine);
  const s = await session(observed.engine, fmt, provider, "A");
  record.stackSamples = [];
  try {
    for (const [id, c, status] of [["base-zh-first", base, "ok"],
      ["missing-glyph-outside", missing, "tex-error"], ["no-output", null, "no-output"],
      ["base-zh-last", base, "ok"]]) {
      const result = c ? await compile(s, c) : await s.compile({
        source: String.raw`\documentclass{article}\begin{document}\end{document}`,
        main: "zh-Hans", languages: ["zh-Hans"],
      });
      verify(result, status);
      const sample = { id, ...observed.read() };
      record.stackSamples.push(sample);
      verifyStack(sample);
      assert.equal(result.stackResets.length, result.streamCounts.length);
      for (const reset of result.stackResets) {
        assert.equal(reset.initial, sample.initial);
        verifyStack(reset);
      }
      sample.resets = result.stackResets;
      if (id === "base-zh-last") assert.equal(hash(result.pdf), cold);
    }
  } finally { s.close(); }
}

async function stackRestoreOnly() {
  await mkdir(out, { recursive: true });
  const engine = await loadEngine();
  const fmt = await readFile(resolve(root, "build/xetex/xelatex.fmt"));
  const record = { passed: false, stackSamples: [] };
  try {
    await stackRestore(engine, fmt, { kind: "nodefs", root: resolve(root, "build/xetex/texmf-view") }, record);
    record.passed = true;
    console.log("PASS A lc-stack-restore");
  } catch (error) { record.failure = error.stack; throw error; }
  finally { await writeFile(resolve(out, "stack-restore.json"), JSON.stringify(record, null, 2) + "\n"); }
}

async function inspect(pdf, name) {
  const path = resolve(out, name + ".pdf");
  await writeFile(path, pdf);
  const { stdout } = await exec(PYTHON, [resolve(root, "tests/xetex/inspect.py"), path]);
  return JSON.parse(stdout);
}

async function cap(reset) {
  const engine = await loadEngine();
  const fmt = await readFile(resolve(root, "build/xetex/xelatex.fmt"));
  const s = await session(engine, fmt, await memfsProvider(), reset);
  try {
    const start = performance.now();
    const r = await s.compile({ source: capSource, main: "zh-Hans", languages: ["zh-Hans"] });
    const ms = performance.now() - start;
    assert.ok(ms < 60000);
    const reached = r.status === "engine-error" && /out of memory|OOM|Aborted|memory access out of bounds/i.test(r.log);
    await writeFile(resolve(out, `cap-${reset}.json`), JSON.stringify({ reached, ms,
      result: { ...r, pdf: r.pdf?.length, xdv: r.xdv?.length } }, null, 2) + "\n");
    if (r.peakMemoryBytes === 268435456) {
      verify(r, "engine-error");
      assert.ok(reached, "allocation failure must abort at the memory ceiling");
    }
    if (reached) verify(r, "engine-error");
    const next = await compile(s, base);
    verify(next);
    await writeFile(resolve(out, `cap-${reset}.json`), JSON.stringify({ reached, ms,
      result: { ...r, pdf: r.pdf?.length, xdv: r.xdv?.length }, afterHash: hash(next.pdf) }, null, 2) + "\n");
    console.log(`CAP ${reset}: ${reached ? "reached" : "unreached"}; peak=${r.peakMemoryBytes}; recovery=ok`);
  } finally { s.close(); }
}

async function measure(reset, engine, fmt, provider) {
  const record = { reset, checks: [], failures: [], samples: [] };
  const observed = reset === "A" ? observeStack(engine) : null;
  const measuredEngine = observed?.engine ?? engine;
  let s;
  const check = async (id, fn) => {
    try { await fn(); record.checks.push({ id, passed: true }); console.log(`PASS ${reset} ${id}`); }
    catch (e) { record.checks.push({ id, passed: false }); record.failures.push({ id, error: e.stack }); console.error(`FAIL ${reset} ${id}: ${e}`); }
  };
  let cold;
  try {
    s = await session(measuredEngine, fmt, provider, reset);
    if (reset === "A") await check("lc-stack-restore", () => stackRestore(engine, fmt, provider, record));
    await check("lc-determinism", async () => {
      const a = await compile(s, base), b = await compile(s, base);
      verify(a); verify(b); cold = hash(a.pdf); assert.equal(hash(b.pdf), cold); record.coldHash = cold;
    });
    await check("lc-50-runs", async () => {
      assert.equal(typeof global.gc, "function", "run with --expose-gc");
      for (let i = 0; i < 50; ++i) {
        let r = await compile(s, base);
        verify(r); assert.equal(hash(r.pdf), cold);
        const sample = { run: i + 1, resetMs: r.resetMs, peakMemoryBytes: r.peakMemoryBytes,
          streamCounts: r.streamCounts };
        if (observed) {
          sample.stackPointer = observed.read(); verifyStack(sample.stackPointer);
          assert.equal(r.stackResets.length, 2);
          for (const reset of r.stackResets) {
            assert.equal(reset.initial, sample.stackPointer.initial);
            verifyStack(reset);
          }
          sample.stackResets = r.stackResets;
        }
        r = null; global.gc(); sample.rss = process.memoryUsage().rss;
        record.samples.push(sample);
        if ((i + 1) % 5 === 0) console.log(`SAMPLE ${reset} ${i + 1}: RSS=${sample.rss} resetMs=${sample.resetMs}`);
      }
      record.medians = Array.from({ length: 10 }, (_, i) =>
        record.samples.slice(i * 5, i * 5 + 5).map((s) => s.rss).sort((a, b) => a - b)[2]);
      const last = record.medians.slice(-5);
      record.rssDelta = record.samples[49].rss - record.samples[4].rss;
      record.continuousGrowth = last.slice(1).every((n, i) => n > last[i]);
      assert.ok(record.samples.every((s) => s.resetMs < 100), "reset overhead exceeds 100 ms");
      assert.ok(record.rssDelta <= 8 * 2 ** 20, `RSS delta ${record.rssDelta}`);
      assert.ok(!record.continuousGrowth, "last five median groups continually increase");
    });
    await check("lc-error-recovery", async () => {
      const bad = await compile(s, missing); verify(bad, "tex-error"); assert.notEqual(bad.texRc, 0);
      const good = await compile(s, base); verify(good); assert.equal(hash(good.pdf), cold);
    });
    s.close(); s = await session(engine, fmt, provider, reset);
    await check("vis-addpack", async () => {
      verify(await compile(s, base)); s.addFontPack("ja", await loadFontPack("ja"));
      const added = await compile(s, jp); verify(added);
      assert.deepEqual(added.fallbackLines, []);
      assert.ok((await inspect(added.pdf, `added-${reset}`)).faces.includes("NotoSansCJKjp-Regular"));
      const fresh = await session(engine, fmt, provider, reset, jp.languages);
      try { const expected = await compile(fresh, jp); verify(expected); assert.equal(hash(added.pdf), hash(expected.pdf)); }
      finally { fresh.close(); }
    });
    s.close(); s = await session(engine, fmt, provider, reset, ["zh-Hans", "ko"]);
    await check("vis-aba", async () => {
      const a = await compile(s, base); verify(a); verify(await compile(s, ko));
      const again = await compile(s, base); verify(again); assert.equal(hash(again.pdf), hash(a.pdf));
    });
    s.close(); s = await session(engine, fmt, provider, reset, ["zh-Hans", "ja"]);
    await check("vis-unmounted", async () => {
      for (const [index, c] of hidden.entries()) {
        const actual = await compile(s, c); verify(actual);
        assert.deepEqual((await inspect(actual.pdf, `hidden-${reset}-${index}`)).faces, ["NotoSansCJKsc-Regular"]);
        assert.ok(actual.fallbackLines.length);
        assert.ok(actual.fallbackLines.every((line) => line.endsWith('"/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf"')));
        const fresh = await session(engine, fmt, provider, reset);
        try { const expected = await compile(fresh, c); verify(expected); assert.equal(hash(actual.pdf), hash(expected.pdf)); }
        finally { fresh.close(); }
      }
    });
    await check("lc-memory-cap", async () => {
      const child = await exec(process.execPath, ["--expose-gc", file, "--cap", reset], { timeout: 60000 });
      console.log(child.stdout.trim());
      record.memoryCap = JSON.parse(await readFile(resolve(out, `cap-${reset}.json`), "utf8"));
      assert.equal(record.memoryCap.afterHash, cold);
    });
  } finally { s?.close(); }
  await writeFile(resolve(out, `${reset}.json`), JSON.stringify(record, null, 2) + "\n");
  return record;
}

async function main() {
  assert.ok(ko, "base-ko must be defined before the visibility tests");
  const engine = await loadEngine();
  const fmt = await readFile(resolve(root, "build/xetex/xelatex.fmt"));
  // Fail before the expensive setup if either required strategy is unavailable.
  for (const reset of ["A", "B"]) createSession(engine, { reset, fmt, texmf: { kind: "memfs", files: new Map() } }).close();
  await mkdir(out, { recursive: true });
  const seed = await session(engine, fmt, { kind: "nodefs", root: resolve(root, "build/xetex/texmf-view") }, "B", ["zh-Hans", "ja", "ko"]);
  const results = [];
  try {
    for (const c of [base, ko, missing, jp, ...hidden]) {
      const r = await seed.compile({ source: assembleXetexDocument(c), main: c.main, languages: c.languages, record: true });
      verify(r, c === missing ? "tex-error" : "ok"); results.push(r);
    }
  } finally { seed.close(); }
  const closure = await probeClosure(results);
  await writeFile(resolve(out, "closure.json"), JSON.stringify(closure, null, 2) + "\n");
  const provider = await memfsProvider();
  const records = [];
  for (const reset of ["A", "B"]) records.push(await measure(reset, engine, fmt, provider));
  assert.ok(records[0].coldHash && records[1].coldHash);
  const split = records[0].coldHash === records[1].coldHash;
  const valid = records.filter((r) => r.failures.length === 0);
  const selected = valid.some((r) => r.reset === "B") ? "B" : valid[0]?.reset ?? null;
  await writeFile(resolve(out, "summary.json"), JSON.stringify({ records, splitInstances: split, selected }, null, 2) + "\n");
  assert.ok(split, "split instances changed PDF bytes");
  assert.ok(selected, "neither reset strategy meets the criteria");
  assert.ok(records.every((r) => r.checks.filter((c) => c.id.startsWith("vis-")).every((c) => c.passed)), "visibility failed");
  console.log(`PASS selected reset ${selected}`);
}

try {
  if (process.argv[2] === "--cap") await cap(process.argv[3]);
  else if (process.argv[2] === "--stack-restore-only") await stackRestoreOnly();
  else await main();
  process.exit(0);
} catch (error) { console.error(error); process.exit(1); }
