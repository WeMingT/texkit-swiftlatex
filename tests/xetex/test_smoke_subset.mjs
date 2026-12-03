import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { CASES } from "./cases.mjs";
import { coreCorpusCases } from "./matrix.mjs";

const subset = () => import("./smoke-subset.mjs");
const delivery = () => import("./delivery-check.mjs");
const all = [...CASES, ...await coreCorpusCases()];
const root = fileURLToPath(new URL("../../", import.meta.url));
const execute = promisify(execFile);
const committed = async () => JSON.parse(await readFile(new URL("./smoke-cases.json", import.meta.url), "utf8")).cases;

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), "smoke-subset-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("case categories include all declared runtime contracts", async () => {
  const { caseCategories } = await subset();
  const c = { id: "fixture", languages: ["zh-Hans", "ja"], main: "zh-Hans", core: true,
    raw: String.raw`\usepackage{ctex,xeCJK,pgfplots}\setCJKmainfont{Fixture}`, nativeReference: { mode: "reference-only" },
    expect: { status: "limitation", fallback: [{ request: "Fixture", actual: "Fallback" }], firstError: "fixture error",
      warnings: [{ pattern: "^warning: fixture$", reason: "fixture" }], workerFirstError: "worker fixture", jamoContiguous: false } };
  assert.deepEqual(caseCategories(c).sort(), ["lang:zh-Hans", "lang:ja", "ctex", "xecjk", "fallback", "core", "pgfplots",
    "status:limitation", "case:fixture", "first-error:fixture error", "warnings", "worker-variant", "native-reference", "jamo"].sort());
  assert.ok(caseCategories({ ...c, id: "core-font-matrix-nfss.generated" }).includes("nfss-matrix"));
  assert.ok(!caseCategories({ ...c, id: "core-font-matrix-lm.generated" }).includes("nfss-matrix"));
  assert.ok(caseCategories({ ...c, raw: String.raw`\documentclass{ctexart}` }).includes("ctex"));
});

test("full case set categories are covered by the committed subset", async () => {
  const { checkSmokeSubset } = await subset();
  checkSmokeSubset(all, await committed());
});

test("a newly declared category cannot be omitted", async () => {
  const { checkSmokeSubset } = await subset(), ids = await committed();
  const withoutJamo = all.map(c => {
    const expect = { ...c.expect }; delete expect.jamoContiguous;
    return { ...c, expect };
  });
  const c = { id: "new-jamo", body: "fixture", languages: ["zh-Hans"], main: "zh-Hans", expect: { status: "ok", jamoContiguous: true } };
  assert.throws(() => checkSmokeSubset([...withoutJamo, c], ids), /jamo/);
});

test("marker controls are required and expanded in corpus order", async () => {
  const { checkSmokeSubset, expandMarkerControls } = await subset();
  const control = all[0], dependent = all.at(-1);
  const inventory = all.map(c => c === dependent ? { ...c, expect: { ...c.expect, markerSameAs: { marker: "fixture", caseId: control.id } } } : c);
  assert.throws(() => checkSmokeSubset(inventory, inventory.filter(c => c.id !== control.id).map(c => c.id)), /marker.*control/i);
  assert.deepEqual(expandMarkerControls(inventory, [dependent.id]), [control.id, dependent.id]);
});

test("unknown and duplicate subset ids are rejected", async () => {
  const { checkSmokeSubset, expandMarkerControls } = await subset(), ids = await committed();
  assert.throws(() => checkSmokeSubset(all, [...ids, "unknown-case"]), /unknown/i);
  assert.throws(() => checkSmokeSubset(all, [...ids, ids[0]]), /duplicate/i);
  assert.throws(() => expandMarkerControls(all, ["unknown-case"]), /unknown/i);
});

for (const id of ["missing-glyph-outside", "core-font-matrix-nfss.generated", "defaults-familydefault-tt-missing"]) {
  test(`the required ${id} control cannot be removed`, async () => {
    const { checkSmokeSubset } = await subset(), ids = await committed();
    assert.ok(ids.includes(id));
    assert.throws(() => checkSmokeSubset(all, ids.filter(value => value !== id)), /missing|coverage|control/i);
  });
}

test("a registered worker warning payload must remain covered", async () => {
  const { checkSmokeSubset, hasWorkerWarningPayload } = await subset(), ids = await committed();
  const warningIds = new Set(all.filter(hasWorkerWarningPayload).map(c => c.id));
  assert.ok(warningIds.size);
  assert.ok(ids.some(id => warningIds.has(id)));
  assert.throws(() => checkSmokeSubset(all, ids.filter(id => !warningIds.has(id))), /warning|missing|coverage/i);
});

test("suggestion is deterministic, complete and includes native controls", async () => {
  const { suggestSmokeSubset, checkSmokeSubset, selectNativeCases } = await subset();
  const ids = suggestSmokeSubset(all);
  assert.deepEqual(suggestSmokeSubset(all), ids);
  checkSmokeSubset(all, ids);
  const native = selectNativeCases(all, ids);
  assert.ok(native.some(c => c.nativeControlOnly && !c.core));
  assert.ok(native.some(c => c.core));
  assert.ok(native.every(c => c.expect.fallback === "none"));
});

test("native selection only narrows executable cases and refuses an empty intersection", async () => {
  const { selectNativeCases } = await subset();
  const executable = CASES.find(c => c.native), fallback = CASES.find(c => !c.native && Array.isArray(c.expect.fallback));
  assert.ok(executable && fallback);
  assert.deepEqual(selectNativeCases(all, [executable.id, fallback.id]).map(c => c.id), [executable.id]);
  assert.throws(() => selectNativeCases(all, [fallback.id]), /empty|no native/i);
});

test("case files validate schema, identities and marker controls", async t => {
  const { readCaseFile, expandMarkerControls } = await subset();
  const dir = await temporary(t), path = join(dir, "cases.json"), dependent = all.find(c => c.expect.markerSameAs);
  await writeFile(path, JSON.stringify({ schemaVersion: 1, cases: [dependent.id] }));
  assert.deepEqual(await readCaseFile(path), [dependent.id]);
  assert.ok(expandMarkerControls(all, await readCaseFile(path)).includes(dependent.expect.markerSameAs.caseId));
  for (const value of [{ schemaVersion: 2, cases: [] }, { schemaVersion: 1 }, { schemaVersion: 1, cases: [] },
    { schemaVersion: 1, cases: [1] }, { schemaVersion: 1, cases: ["fixture", "fixture"] }]) {
    await writeFile(path, JSON.stringify(value));
    await assert.rejects(readCaseFile(path), /schema|case|duplicate|empty/i);
  }
});

function summary(paths, status = "ok") {
  return { engine: "session", reset: "A", cases: [{ id: "fixture", passed: true, expectationStatus: status,
    result: { opened: { xetex: paths, xdvipdfmx: [] } } }] };
}

test("delivery checks allow only declared core and delta paths", async () => {
  const { checkDelivery } = await delivery();
  const core = new Set(["tex/core.sty"]), delta = new Set(["tex/delta.sty"]);
  for (const status of ["ok", "limitation"])
    checkDelivery(summary(["/texlive/texmf-dist/tex/core.sty", "/texlive/texmf-dist/tex/delta.sty", "/texlive/texmf-dist/ls-R", "/work/main.tex"], status), { core, delta });
  assert.throws(() => checkDelivery(summary(["/texlive/texmf-dist/tex/outside.sty"]), { core, delta }), /outside\.sty/);
  assert.throws(() => checkDelivery(summary(["/texlive/texmf-dist/tex/outside.sty"], "limitation"), { core, delta }), /outside\.sty/);
});

test("delivery checks reject empty, failed, duplicate or unrecorded input", async () => {
  const { checkDelivery } = await delivery(), sets = { core: new Set(), delta: new Set() };
  for (const value of [{ engine: "session", cases: [] }, { ...summary([]), engine: "worker" },
    { ...summary([]), cases: [{ id: "fixture", passed: false }] },
    { ...summary([]), cases: [{ id: "fixture", passed: true, result: {} }] },
    { ...summary([]), cases: [...summary([]).cases, ...summary([]).cases] }])
    assert.throws(() => checkDelivery(value, sets), /empty|session|failed|access|opened|duplicate/i);
});

test("delivery CLI reads the declared core columns and reports unknown paths", async t => {
  const dir = await temporary(t);
  await writeFile(join(dir, "summary.json"), JSON.stringify(summary(["/texlive/texmf-dist/tex/outside-fixture.sty"])));
  await assert.rejects(execute(process.execPath, [join(root, "tests/xetex/delivery-check.mjs"), dir]),
    error => error.code === 1 && /outside-fixture\.sty/.test(error.stderr));
});

test("delivery CLI rejects an incomplete scope behind a passing summary", async t => {
  const dir = await temporary(t);
  await writeFile(join(dir, "summary.json"), JSON.stringify(summary(["/work/main.tex"])));
  await writeFile(join(dir, "raw-matrix.json"), JSON.stringify({ schemaVersion: 1, engine: "session", complete: false, cases: [] }));
  await assert.rejects(execute(process.execPath, [join(root, "tests/xetex/delivery-check.mjs"), dir]),
    error => error.code === 1 && /incomplete|fresh/i.test(error.stderr));
});

test("native stages read this smoke input in a source-only fixture", async t => {
  const dir = await temporary(t), executable = CASES.find(c => c.nativeControlOnly && c.native);
  assert.ok(executable);
  for (const path of ["tests", "scripts", "config", "closure"]) await cp(join(root, path), join(dir, path), { recursive: true });
  const matrix = join(dir, "build/smoke-matrix"), output = join(dir, "build/smoke-native"), list = join(dir, "cases.json");
  await mkdir(join(matrix, executable.id), { recursive: true });
  await writeFile(join(matrix, "summary.json"), JSON.stringify({ cases: [{ id: executable.id, passed: true }] }));
  await writeFile(join(matrix, executable.id, "main.tex"), "stale source fixture");
  await writeFile(list, JSON.stringify({ schemaVersion: 1, cases: [executable.id] }));
  for (const stage of ["native", "compare"])
    await assert.rejects(execute(process.execPath, [join(dir, "tests/xetex/native-compare.mjs"), "--stage", stage,
      "--only-file", list, "--matrix-out", matrix, "--out", output]),
    error => error.code === 1 && /matrix source is stale/.test(error.stderr));
  await assert.rejects(readFile(join(dir, "build/xetex/matrix-out/summary.json")), { code: "ENOENT" });
});
