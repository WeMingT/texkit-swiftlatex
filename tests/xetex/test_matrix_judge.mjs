import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const producer = () => import("./matrix-produce.mjs");
const matrix = () => import("./matrix.mjs");

function rawOutput(status = "ok", engine = "session") {
  return {
    result: { status, log: status === "ok" ? "fixture log" : "! fixture error", dvipdfmxStderr: "",
      texRc: status === "ok" ? 0 : 1, dvipdfmxRc: status === "ok" ? 0 : null,
      peakMemoryBytes: 1048576, missingGlyphs: [], fallbackLines: [],
      opened: { xetex: ["/texmf/fixture.sty"], xdvipdfmx: [] },
      compileMs: 25.5, resetMs: 1.25,
      streamCounts: [{ applet: "xelatex", stdout: 4, stderr: 0 },
        ...(status === "ok" ? [{ applet: "xdvipdfmx", stdout: 0, stderr: 1 }] : [])],
      pdf: status === "ok" ? new Uint8Array([37, 80, 68, 70, 10]) : null,
      xdv: engine === "session" ? 17 : null },
    inspection: status === "ok" ? { faces: ["Fixture"], text: "fixture text", runs: [], pages: 1 } : null,
    svg: status === "ok" ? { rc: 0, svg: '<svg width="1" height="1"><path d="M0 0"/></svg>' } : null,
  };
}

const fixtureCase = { id: "fixture", body: "source", expect: { status: "ok", fallback: "none",
  faces: { includes: ["Fixture"] }, text: { includes: ["fixture text"] } } };

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), "matrix-judge-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("raw output round-trips successful session and worker bytes", async t => {
  const { writeRawOutput, readRawOutput } = await producer();
  for (const engine of ["session", "worker"]) {
    const directory = await temporary(t), raw = rawOutput("ok", engine);
    await writeRawOutput(directory, raw);
    assert.deepEqual(await readRawOutput(directory), raw);
    assert.deepEqual(new Uint8Array(await readFile(join(directory, "main.pdf"))), raw.result.pdf);
    const metadata = JSON.parse(await readFile(join(directory, "raw-result.json"), "utf8"));
    assert.equal(metadata.schemaVersion, 1);
    assert.equal(metadata.result.pdf, raw.result.pdf.length);
    assert.equal(metadata.result.xdv, engine === "session" ? 17 : null);
  }
});

test("raw output round-trips non-success and removes stale success files", async t => {
  const { writeRawOutput, readRawOutput } = await producer();
  const directory = await temporary(t);
  await writeRawOutput(directory, rawOutput());
  const raw = rawOutput("tex-error", "worker");
  await writeRawOutput(directory, raw);
  assert.deepEqual(await readRawOutput(directory), raw);
  for (const name of ["main.pdf", "main.svg", "inspection.json"]) {
    await assert.rejects(readFile(join(directory, name)), { code: "ENOENT" });
  }
});

test("raw output rejects missing members and inconsistent lengths", async t => {
  const { writeRawOutput, readRawOutput } = await producer();
  for (const missing of ["raw-result.json", "main.log", "xdvipdfmx.stderr", "main.pdf", "main.svg", "inspection.json"]) {
    const directory = await temporary(t);
    await writeRawOutput(directory, rawOutput());
    await rm(join(directory, missing));
    await assert.rejects(readRawOutput(directory), undefined, missing);
  }
  const directory = await temporary(t);
  await writeRawOutput(directory, rawOutput());
  await writeFile(join(directory, "main.pdf"), new Uint8Array([37]));
  await assert.rejects(readRawOutput(directory), /PDF.*length|length.*PDF/i);
});

test("raw output rejects stale non-success files and incomplete production", async t => {
  const { writeRawOutput, readRawOutput } = await producer();
  const directory = await temporary(t);
  await writeRawOutput(directory, rawOutput("tex-error"));
  await writeFile(join(directory, "main.pdf"), new Uint8Array([1]));
  await assert.rejects(readRawOutput(directory), /unexpected|stale/i);
  const incomplete = rawOutput();
  incomplete.inspection = null;
  await assert.rejects(writeRawOutput(await temporary(t), incomplete), /inspection/i);
});

test("judge-only reproduces records for successful and non-success output", async () => {
  const { judgeRawOutput } = await matrix();
  for (const engineKind of ["session", "worker"]) {
    const raw = rawOutput("ok", engineKind);
    const options = { engineKind, summaries: [] };
    const first = judgeRawOutput(fixtureCase, "wrapped source", raw, options);
    assert.deepEqual(judgeRawOutput(fixtureCase, "wrapped source", raw, options), first);
    assert.equal(first.passed, true);
    assert.equal(first.result.pdf, 5);
    assert.equal(first.result.xdv, engineKind === "session" ? 17 : null);
    const failedRaw = rawOutput("tex-error", engineKind);
    const negative = { ...fixtureCase, expect: { status: "tex-error", firstError: "fixture error" } };
    assert.deepEqual(judgeRawOutput(negative, "wrapped source", failedRaw, options),
      judgeRawOutput(negative, "wrapped source", failedRaw, options));
  }
});

test("judge-only validates exact source, selected IDs, engine and reset", async t => {
  const { validateJudgeInputs } = await matrix();
  const directory = await temporary(t);
  const input = { id: "fixture", source: "wrapped source" };
  const scope = { schemaVersion: 1, complete: true, engine: "session", reset: "B", cases: [input] };
  await writeFile(join(directory, "main.tex"), input.source);
  await validateJudgeInputs(scope, { engine: "session", reset: "B", cases: [input] }, () => directory);
  await assert.rejects(validateJudgeInputs(scope, { engine: "worker", reset: "A", cases: [input] }, () => directory), /engine|reset/i);
  await assert.rejects(validateJudgeInputs(scope, { engine: "session", reset: "A", cases: [input] }, () => directory), /reset/i);
  await assert.rejects(validateJudgeInputs(scope, { engine: "session", reset: "B", cases: [{ ...input, id: "other" }] }, () => directory), /case|identit|scope/i);
  await writeFile(join(directory, "main.tex"), "changed source");
  await assert.rejects(validateJudgeInputs(scope, { engine: "session", reset: "B", cases: [input] }, () => directory), /source/i);
  await assert.rejects(validateJudgeInputs({ ...scope, complete: false }, scope, () => directory), /incomplete/i);
});

test("worker judgement still compares PDF bytes with the session", async () => {
  const { judgeRawOutput } = await matrix();
  const raw = rawOutput("ok", "worker");
  assert.equal(judgeRawOutput(fixtureCase, "source", raw, {
    engineKind: "worker", summaries: [], referencePdf: raw.result.pdf }).passed, true);
  assert.throws(() => judgeRawOutput(fixtureCase, "source", raw, {
    engineKind: "worker", summaries: [], referencePdf: new Uint8Array([0]) }), /worker PDF differs from session/);
});

test("judge-only rejects bytes that decode to the expected replacement character", async t => {
  const { validateJudgeInputs } = await matrix();
  const directory = await temporary(t);
  const input = { id: "fixture", source: String.fromCharCode(0xFFFD) };
  const scope = { schemaVersion: 1, complete: true, engine: "session", reset: "B", cases: [input] };
  await writeFile(join(directory, "main.tex"), new Uint8Array([0xff]));
  await assert.rejects(validateJudgeInputs(scope, scope, () => directory), /source/i);
});

test("judge-only compares the actual UTF-8 encoding of wrapped source", async t => {
  const { validateJudgeInputs } = await matrix();
  const directory = await temporary(t);
  const input = { id: "fixture", source: String.fromCharCode(0xD800) };
  const scope = { schemaVersion: 1, complete: true, engine: "session", reset: "B", cases: [input] };
  await writeFile(join(directory, "main.tex"), Buffer.from(input.source, "utf8"));
  await validateJudgeInputs(scope, scope, () => directory);
});

for (const name of ["raw-result.json", "main.log", "xdvipdfmx.stderr", "inspection.json", "main.svg"]) {
  test(`raw output rejects invalid UTF-8 in ${name}`, async t => {
    const { writeRawOutput, readRawOutput } = await producer();
    const directory = await temporary(t), raw = rawOutput();
    const replacement = String.fromCharCode(0xFFFD);
    raw.result.log = replacement;
    raw.result.dvipdfmxStderr = replacement;
    raw.inspection.text = replacement;
    raw.svg.svg = `<svg><path/><!--${replacement}--></svg>`;
    await writeRawOutput(directory, raw);
    const bytes = await readFile(join(directory, name));
    const position = bytes.indexOf(Buffer.from(replacement));
    assert.ok(position >= 0);
    const invalid = name === "main.svg" ? Buffer.from([0xff, 0xfe, 0xfd]) : Buffer.from([0xff]);
    await writeFile(join(directory, name), Buffer.concat([bytes.subarray(0, position), invalid, bytes.subarray(position + 3)]));
    await assert.rejects(readRawOutput(directory), /UTF-8|raw.*(?:log|stderr)/i);
  });
}

test("judge-only invalidates an old summary before rejecting changed source", async t => {
  const { assembleMatrixDocument } = await matrix();
  const { CASES } = await import("./cases.mjs");
  const directory = await temporary(t), c = CASES.find(c => c.id === "base-zh");
  const source = assembleMatrixDocument(c);
  await mkdir(join(directory, c.id));
  await writeFile(join(directory, c.id, "main.tex"), source + "changed");
  await writeFile(join(directory, "raw-matrix.json"), JSON.stringify({
    schemaVersion: 1, complete: true, engine: "session", reset: "B", compareSession: false,
    cases: [{ id: c.id, source }] }));
  await writeFile(join(directory, "summary.json"), JSON.stringify({ cases: [{ id: c.id, passed: true }] }));
  await assert.rejects(promisify(execFile)(process.execPath, [
    fileURLToPath(new URL("./matrix.mjs", import.meta.url)), "--only", c.id,
    "--engine", "session", "--reset", "B", "--shards", "1", "--judge-only", "--out", directory,
  ]), error => error.code === 1 && /judge source file changed/.test(error.stderr));
  await assert.rejects(readFile(join(directory, "summary.json")), { code: "ENOENT" });
});
