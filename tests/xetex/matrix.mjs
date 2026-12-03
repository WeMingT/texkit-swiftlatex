import assert from "node:assert/strict";
import { PYTHON } from "./python.mjs";
import { readFile, mkdir, writeFile, readdir, rm, realpath } from "node:fs/promises";
import { execFileSync, spawn } from "node:child_process";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { CASES } from "./cases.mjs";
import { assembleXetexDocument } from "./header.mjs";
import { openProducer, readRawOutput, writeRawOutput } from "./matrix-produce.mjs";
import { cacheKey, collectRunInputs, keyParts, openCache } from "./matrix-cache.mjs";
import { readCaseFile, expandMarkerControls } from "./smoke-subset.mjs";
import { checkJamoRun } from "./jamo.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const hash = source => createHash("sha256").update(source).digest("hex");

export function resolveShardCount(value, maxShards, autoShards) {
  assert.ok(Number.isInteger(maxShards) && maxShards >= 1);
  assert.ok(Number.isInteger(autoShards) && autoShards >= 1 && autoShards <= maxShards);
  if (value === "auto") return autoShards;
  assert.match(String(value), /^[1-9][0-9]*$/, "invalid shard count");
  const count = Number(value);
  assert.ok(Number.isSafeInteger(count) && count <= maxShards, "shard count exceeds the resource limit");
  return count;
}

export function partitionCases(cases, count) {
  resolveShardCount(count, count, count);
  assert.ok(cases.length, "cannot partition an empty case set");
  const positions = new Map(cases.map((c, index) => [c.id, index]));
  assert.equal(positions.size, cases.length, "duplicate case id");
  const parents = cases.map((_, index) => index);
  const find = index => parents[index] === index ? index : (parents[index] = find(parents[index]));
  for (let index = 0; index < cases.length; index++) {
    const control = cases[index].expect.markerSameAs?.caseId;
    if (control === undefined) continue;
    const before = positions.get(control);
    assert.ok(before !== undefined && before < index, `missing or unordered marker control: ${control}`);
    parents[find(index)] = find(before);
  }
  const groups = new Map();
  for (let index = 0; index < cases.length; index++) {
    const key = find(index);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(cases[index].id);
  }
  const pieces = Array.from({length: Math.min(count, groups.size)}, () => new Set());
  [...groups.values()].forEach((group, index) => group.forEach(id => pieces[index % pieces.length].add(id)));
  return pieces.map(piece => cases.filter(c => piece.has(c.id)).map(c => c.id));
}

export function mergeShardRecords(orderedIds, shardRecords) {
  const expected = new Set(orderedIds), found = new Map();
  assert.equal(expected.size, orderedIds.length, "duplicate requested case id");
  for (const records of shardRecords) {
    assert.ok(Array.isArray(records), "invalid shard record list");
    for (const record of records) {
      assert.ok(expected.has(record.id) && !found.has(record.id), `unexpected or duplicate shard case: ${record.id}`);
      found.set(record.id, record);
    }
  }
  assert.equal(found.size, expected.size, "missing shard case records");
  return orderedIds.map(id => found.get(id));
}

export async function runShardProcesses(out, commands) {
  await mkdir(out, {recursive: true});
  await rm(resolve(out, "summary.json"), {force: true});
  const directory = resolve(out, ".shards");
  await mkdir(directory); // Existing partial shard records require a new output directory.
  const exits = await Promise.all(commands.map(command => new Promise(resolveExit => {
    const child = spawn(command[0], command.slice(1), {stdio: "inherit"});
    child.once("error", error => resolveExit({error}));
    child.once("close", (code, signal) => resolveExit({code, signal}));
  })));
  assert.ok(exits.every(exit => exit.code === 0 && !exit.error), `shard process failed: ${JSON.stringify(exits)}`);
  return Promise.all(commands.map((_, index) => readFile(resolve(directory, `${index}.json`), "utf8").then(JSON.parse)));
}

export const CORE_RUNTIME_EXCLUSIONS = [
  "fonts/tfm/public/latex-fonts/line10.tfm",
  "fonts/type1/public/amsfonts/latxfont/line10.pfb",
  "tex/latex/cancel/cancel.sty",
];

export function expectedRuntimeStatus(expect) {
  if (expect.status !== "limitation") return expect.status;
  assert.ok(expect.limitations?.length, "a limited document requires explicit evidence");
  return "ok";
}

export function validateMainExpectations(inventory, main) {
  assert.deepEqual(inventory.runtimeExcludedPaths, CORE_RUNTIME_EXCLUSIONS);
  const core = new Map(inventory.coreCases.map(entry => [entry.id, entry]));
  for (const [name, expectation] of Object.entries(main)) {
    const entry = core.get(`core-${name}`);
    assert.ok(entry, `missing main case: ${name}`);
    if (expectation.expect === "success") continue;
    assert.equal(entry.expect.status, expectation.expect === "limitation" ? "limitation" : "tex-error",
      `main non-success promoted: ${name}`);
    if (name === "53-cancel") {
      assert.equal(entry.expect.firstErrorPattern, expectation.logPattern);
      assert.equal(entry.nativeReference?.mode, "reference-only", "missing native cancel reference");
    }
  }
  for (const entry of inventory.coreCases) {
    const workerError = ["workerFirstError", "workerFirstErrorPattern", "workerFirstErrorReason"];
    if (entry.id === "core-61-unsupported-graphdrawing" || workerError.some(key => key in entry.expect)) {
      assert.equal(entry.id, "core-61-unsupported-graphdrawing", "unexpected worker error variant");
      assert.equal(entry.expect.status, "tex-error", "worker negative promoted");
      assert.ok(entry.expect.workerFirstError && entry.expect.workerFirstErrorReason, "missing worker error evidence");
      assert.equal(entry.expect.workerFirstErrorPattern, main["61-unsupported-graphdrawing"].logPattern);
      assert.match("! " + entry.expect.workerFirstError, new RegExp(entry.expect.workerFirstErrorPattern));
    }
    if (!entry.nativeReference) continue;
    assert.equal(entry.id, "core-53-cancel", "unexpected native-only reference");
    assert.equal(entry.expect.status, "tex-error");
    assert.equal(entry.nativeReference.mode, "reference-only");
    assert.equal(entry.nativeReference.expect.status, "ok");
    assert.ok(entry.nativeReference.reason, "missing native reference reason");
  }
}

export async function prepareCoreRuntimeView(view) {
  assert.equal(await realpath(view), resolve(root, "build/xetex/texmf-view"),
    "runtime exclusions apply only to the generated view");
  for (const path of CORE_RUNTIME_EXCLUSIONS) await rm(resolve(view, path), { force: true });
  const texlive = process.env.TEXLIVE_ROOT ?? resolve(process.env.HOME, "texlive/2025");
  execFileSync(resolve(texlive, "bin/x86_64-linux/mktexlsr"), [view], { encoding: "utf8" });
}

export function assembleMatrixDocument(c) {
  let source = assembleXetexDocument(c);
  if (c.core) source = c.sourcePrefix + source.replace(String.raw`\documentclass{standalone}`, c.documentDeclaration);
  if (c.omitHeaderLine) {
    assert.ok(c.nativeControlOnly, "only a control may omit a header line");
    const line = c.omitHeaderLine + "\n";
    assert.equal(source.split(line).length, 2, "control header line must be unique");
    source = source.replace(line, "");
  }
  return source;
}

export function coreExpectationForEngine(c, engineKind) {
  assert.ok(["session", "worker"].includes(engineKind), "unknown core execution engine");
  if (engineKind === "worker" && c.id === "core-61-unsupported-graphdrawing")
    assert.ok(c.expect.workerFirstError, "missing worker first error");
  if (engineKind !== "worker" || !c.expect.workerFirstError) return c.expect;
  assert.equal(c.id, "core-61-unsupported-graphdrawing", "unexpected worker error variant");
  assert.equal(c.expect.status, "tex-error", "worker negative promoted");
  assert.ok(c.expect.workerFirstErrorReason && c.expect.workerFirstErrorPattern, "missing worker error evidence");
  return { ...c.expect, firstError: c.expect.workerFirstError,
    firstErrorPattern: c.expect.workerFirstErrorPattern };
}

export function validateCoreEvidence(c, result, inspection, svg, engineKind = "session") {
  const expect = coreExpectationForEngine(c, engineKind);
  assert.equal(result.status, expectedRuntimeStatus(expect), `core status: ${c.id}`);
  const text = result.log + "\n" + (result.dvipdfmxStderr ?? "");
  if (expect.firstError) {
    const first = result.log.split("\n").find(line => line.startsWith("!")) ?? "";
    assert.ok(first.replace(/^!\s*/, "").startsWith(expect.firstError), `core first error: ${c.id}: ${first}`);
    if (expect.firstErrorPattern) assert.match(first, new RegExp(expect.firstErrorPattern));
  }
  const warnings = text.split("\n").filter(line => /\bwarning:/i.test(line));
  for (const line of warnings) {
    // The worker prefixes applet stderr once; retained converter prefixes stay intact.
    const payload = line.replace(/^(?:xetex|xdvipdfmx): /, "");
    assert.ok((expect.warnings ?? []).some(item => item.reason &&
      (new RegExp(item.pattern).test(line) || new RegExp(item.pattern).test(payload))),
    `unregistered core warning: ${c.id}: ${line}`);
  }
  for (const item of expect.limitations ?? []) {
    assert.ok(item.reason, "empty limitation reason");
    if (item.logPattern) assert.match(text, new RegExp(item.logPattern), `missing limitation evidence: ${c.id}`);
    if (item.pages) assert.equal(inspection?.pages, item.pages, `limitation pages: ${c.id}`);
  }
  if (result.status === "ok") {
    assert.equal(inspection.pages, expect.pages, `core page count: ${c.id}`);
    assert.deepEqual(inspection.faces, expect.fontFaces, `core font identity: ${c.id}`);
    if (svg) {
      const size = /<svg[^>]+width="([0-9.]+)(?:pt)?"[^>]+height="([0-9.]+)(?:pt)?"/.exec(svg.svg);
      assert.ok(size && Number(size[1]) > 0 && Number(size[2]) > 0, `core SVG dimensions: ${c.id}`);
      assert.deepEqual({ width: Number(size[1]), height: Number(size[2]) }, expect.svgSize,
        `core SVG size drift: ${c.id}`);
    }
  }
  if (result.status === "no-output") assert.ok(text.includes("No pages of output."), "missing no-output evidence");
}

export async function coreCorpusCases() {
  const cases = [];
  const inventory = JSON.parse(await readFile(resolve(root, "tests/xetex/core-expectations.json"), "utf8"));
  const main = JSON.parse(await readFile(resolve(root, "tests/corpus/expectations.json"), "utf8"));
  validateMainExpectations(inventory, main.cases);
  assert.equal(inventory.schemaVersion, 1);
  assert.equal(inventory.cjkCases.length, CASES.length);
  for (let index = 0; index < CASES.length; index++) {
    const c = CASES[index], entry = inventory.cjkCases[index];
    assert.equal(entry.id, c.id, "CJK case order/identity drift");
    assert.equal(entry.sourceSha256, hash(c.raw ?? c.body), `CJK source drift: ${c.id}`);
    assert.equal(entry.documentSha256, hash(assembleMatrixDocument(c)), `CJK wrapper drift: ${c.id}`);
  }
  for (const directory of ["tests/corpus", "tests/spike-corpus"]) {
    const names = (await readdir(resolve(root, directory))).filter(name => name.endsWith(".tex")).sort();
    for (const name of names) {
      const source = await readFile(resolve(root, directory, name), "utf8");
      const declaration = /^\\documentclass(?:\[[^\]]*\])?\{[^{}]+\}(?:\[[^\]]*\])?/m.exec(source);
      const begin = /^\\begin\{document\}/m.exec(source);
      const end = /^\\end\{document\}/m.exec(source);
      assert.ok(declaration && begin && end, `incomplete document: ${directory}/${name}`);
      const start = declaration.index + declaration[0].length;
      assert.ok(start <= begin.index && begin.index < end.index, `document order: ${name}`);
      const id = `core-${basename(name, ".tex")}`, path = `${directory}/${name}`;
      const entry = inventory.coreCases[cases.length];
      assert.ok(entry && entry.id === id && entry.path === path, `uncovered/unknown core case: ${path}`);
      assert.equal(entry.sourceSha256, hash(source), `core source drift: ${id}`);
      assert.equal(entry.wrapper.kind, "preserve-class-and-body");
      assert.equal(entry.wrapper.documentDeclaration, declaration[0]);
      assert.deepEqual(entry.wrapper.packages,
        ["core-60-unsupported-clickable", "core-71-limit-legend-ref"].includes(id) ? ["pgfplots"] : [],
        "unknown, duplicate or misplaced core wrapper package");
      assert.ok(entry.basis.length, `missing core expectation basis: ${id}`);
      const c = { id, main: "zh-Hans", core: true, sourcePath: path, sourceSha256: hash(source),
        documentDeclaration: declaration[0], sourcePrefix: source.slice(0, declaration.index),
        languages: ["zh-Hans"], raw: source, native: true,
        blockPreamble: [...entry.wrapper.packages.map(name => `\\usepackage{${name}}`),
          source.slice(start, begin.index)].join("\n"),
        body: source.slice(begin.index + begin[0].length, end.index), expect: entry.expect,
        nativeReference: entry.nativeReference };
      assert.equal(entry.documentSha256, hash(assembleMatrixDocument(c)), `core wrapper drift: ${id}`);
      cases.push(c);
    }
  }
  assert.equal(new Set(cases.map(c => c.id)).size, cases.length, "duplicate core case id");
  assert.equal(cases.length, inventory.coreCases.length, "extra core expectations");
  assert.equal(cases.length, 68, "core corpus count drift");
  assert.equal(inventory.originalCoreCases.length, 32, "original core coverage drift");
  assert.equal(new Set(inventory.originalCoreCases.map(c => c.id)).size, 32, "duplicate original core input");
  for (const entry of inventory.originalCoreCases) {
    const c = cases.find(c => c.id === entry.id);
    assert.ok(c, `missing original core input: ${entry.id}`);
    assert.equal(entry.path, c.sourcePath);
    assert.equal(entry.currentSourceSha256, c.sourceSha256, `original core source drift: ${entry.id}`);
    if (entry.sourceSha256 !== entry.currentSourceSha256)
      assert.ok(entry.sourceChangeReason, `unregistered original input change: ${entry.id}`);
  }
  return cases;
}

function expectText(text, expect = {}) {
  for (const part of expect.includes ?? []) assert.ok(text.includes(part), `missing text: ${part}`);
  for (const part of expect.excludes ?? []) assert.ok(!text.includes(part), `unexpected text: ${part}`);
}

function check(c, result, inspection, svg, summaries, engineKind) {
  const expect = c.core ? coreExpectationForEngine(c, engineKind) : c.expect;
  assert.equal(result.status, expectedRuntimeStatus(expect), result.log + "\n" + result.dvipdfmxStderr);
  assert.ok(result.peakMemoryBytes <= 268435456, `linear memory: ${result.peakMemoryBytes}`);
  if (expect.firstError) {
    const first = result.log.split("\n").find((line) => line.startsWith("!"))
      ?? result.missingGlyphs?.[0] ?? "";
    assert.ok(first.replace(/^!\s*/, "").startsWith(expect.firstError), first);
  }
  assert.ok(Array.isArray(result.missingGlyphs), "missing glyph records are required");
  if (result.missingGlyphs.length && result.texRc === 0) {
    assert.equal(result.status, "tex-error");
    assert.equal(result.dvipdfmxRc, null);
    assert.equal(result.pdf, null);
    assert.deepEqual(result.streamCounts.map((s) => s.applet), ["xelatex"]);
  }
  if (engineKind === "worker" && result.missingGlyphs.length) {
    assert.equal(result.status, "tex-error");
    assert.equal(result.pdf, null);
    assert.deepEqual(result.streamCounts.map(s => s.applet), ["xelatex"]);
  }
  expectText(result.log + "\n" + result.dvipdfmxStderr, expect.log);
  if (c.core) validateCoreEvidence(c, result, inspection, svg, engineKind);
  if (expect.fallback === "none") assert.deepEqual(result.fallbackLines, []);
  else if (Array.isArray(expect.fallback)) {
    const expected = expect.fallback.map((f) => `texkit-font-fallback: "${f.request}" -> "${f.actual}"`);
    assert.deepEqual([...new Set(result.fallbackLines)].sort(), [...new Set(expected)].sort());
  }
  if (result.status === "ok") {
    if (engineKind === "session") {
      assert.equal(result.texRc, 0);
      assert.equal(result.dvipdfmxRc, 0);
    } else assert.deepEqual(result.streamCounts.map(s => s.applet), ["xelatex", "xdvipdfmx"]);
    assert.ok(result.pdf?.length);
    assert.equal(svg.rc, 0);
    assert.ok(svg.svg.includes("<path"));
    assert.ok(!svg.svg.includes("<text"));
    for (const face of expect.faces?.includes ?? []) assert.ok(inspection.faces.includes(face), `missing face: ${face}`);
    for (const face of expect.faces?.excludes ?? []) assert.ok(!inspection.faces.includes(face), `unexpected face: ${face}`);
    for (const run of expect.runs ?? []) {
      assert.ok(inspection.runs.some((r) => r.face === run.face && r.text.includes(run.text)),
        `missing font run: ${JSON.stringify(run)}; actual: ${JSON.stringify(inspection.runs)}`);
    }
    expectText(inspection.text, expect.text);
    if (expect.textLines) assert.ok(inspection.text.split("\n").filter((s) => s.trim()).length >= expect.textLines);
  }
  if (expect.markerSameAs) {
    const { marker, caseId } = expect.markerSameAs;
    const value = (log) => log.split("\n").find((line) => line.startsWith(marker + "="));
    assert.ok(value(result.log), `missing marker: ${marker}`);
    const previous = summaries.find((s) => s.id === caseId);
    assert.ok(previous?.passed, `missing comparison case: ${caseId}`);
    assert.equal(value(result.log), value(previous.result.log));
  }
  if (expect.jamoContiguous !== undefined) {
    const run = checkJamoRun(result.log);
    if (expect.jamoContiguous) assert.ok(run.ok, `Jamo output run: ${run.reason}`);
    else assert.equal(run.reason, "split", "Jamo negative control must split");
  }
}


export function matrixRecord(c, source, raw, passed, failure) {
  const { result, inspection } = raw;
  return { id: c.id, sourceSha256: hash(c.raw ?? c.body), documentSha256: hash(source), passed, failure,
    expectationStatus: c.expect.status,
    result: { ...result, pdf: result.pdf?.length ?? null, xdv: result.xdv }, inspection };
}

export function judgeRawOutput(c, source, raw, { engineKind = "session", summaries = [], referencePdf } = {}) {
  const { result, inspection, svg } = raw;
  check(c, result, inspection, svg, summaries, engineKind);
  if (referencePdf !== undefined && result.status === "ok") {
    assert.equal(engineKind, "worker", "PDF comparison requires worker mode");
    assert.deepEqual(result.pdf, new Uint8Array(referencePdf), `worker PDF differs from session: ${c.id}`);
  }
  return matrixRecord(c, source, raw, true, null);
}

async function validateSourceFile(directory, source, id) {
  assert.deepEqual(await readFile(resolve(directory, "main.tex")), Buffer.from(source, "utf8"),
    `judge source file changed: ${id}`);
}

export async function validateJudgeInputs(scope, expected, caseDirectory) {
  assert.equal(scope.schemaVersion, 1, "unsupported matrix input schema");
  assert.equal(scope.complete, true, "incomplete matrix production");
  assert.equal(scope.engine, expected.engine, "judge engine differs from production");
  assert.equal(scope.reset, expected.reset, "judge reset differs from production");
  assert.equal(Boolean(scope.compareSession), Boolean(expected.compareSession), "judge comparison mode differs from production");
  assert.ok(Array.isArray(scope.cases), "missing matrix input scope");
  assert.deepEqual(scope.cases.map(c => c.id), expected.cases.map(c => c.id), "judge case identities differ from production");
  for (let index = 0; index < expected.cases.length; index++) {
    const c = expected.cases[index];
    assert.equal(scope.cases[index].source, c.source, `judge source differs from production: ${c.id}`);
    await validateSourceFile(caseDirectory(c.id), c.source, c.id);
    if (c.key !== undefined) {
      assert.equal(scope.cases[index].key, c.key, `judge production key changed: ${c.id}`);
      const input = JSON.parse(await readFile(resolve(caseDirectory(c.id), "input-key.json"), "utf8"));
      assert.equal(input.schemaVersion, 1, "invalid production key schema");
      assert.equal(input.key, c.key, `judge input key changed: ${c.id}`);
    }
  }
}

async function produceRawCase(c, source, directory, input, cache, getProducer) {
  await mkdir(directory, { recursive: true });
  await rm(resolve(directory, "raw-result.json"), { force: true });
  await rm(resolve(directory, "input-key.json"), { force: true });
  await rm(resolve(directory, "result.json"), { force: true });
  await writeFile(resolve(directory, "main.tex"), source);
  let raw = cache ? await cache.get(input.key) : null;
  if (raw) console.log(`CACHE HIT ${c.id}`);
  else raw = await (await getProducer()).produce(c, source);
  await writeRawOutput(directory, raw);
  await writeFile(resolve(directory, "input-key.json"), JSON.stringify(input, null, 2) + "\n");
  if (cache) await cache.put(input.key, directory);
  return raw;
}

function productionScheduling() {
  // Hash production functions separately so predicate changes can rejudge cached bytes.
  return JSON.stringify({ exclusions: CORE_RUNTIME_EXCLUSIONS,
    functions: [assembleMatrixDocument, prepareCoreRuntimeView, partitionCases, resolveShardCount, produceRawCase,
      readCaseFile, expandMarkerControls]
      .map(operation => operation.toString()) });
}

async function main() {
  const args = process.argv.slice(2);
  if (process.env.CI === "true" || process.env.GITHUB_ACTIONS === "true")
    assert.ok(!args.includes("--cache") && !args.includes("--judge-only"), "cache and judge-only are forbidden in CI");
  const cases = [...CASES, ...await coreCorpusCases()];
  let out = resolve(root, "build/xetex/matrix-out");
  let engineDirectory = resolve(root, "build/xetex");
  const order = ["zh-Hans", "zh-Hant", "ja", "ko"];
  let only, onlyFile, reset = "B", writeGolden = false, judgeOnly = false;
  let engineKind = "session", compareSession, shards = "auto", shardRecord;
  let cacheDirectory, cacheMaxBytes = 2147483648;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--only") only = args[++i].split(",");
    else if (args[i] === "--only-file") {
      const value = args[++i];
      assert.ok(value && !value.startsWith("--"), "missing case selection file");
      onlyFile = resolve(root, value);
    }
    else if (args[i] === "--reset") reset = args[++i];
    else if (args[i] === "--write-golden") writeGolden = true;
    else if (args[i] === "--judge-only") judgeOnly = true;
    else if (args[i] === "--cache") {
      const value = args[++i];
      assert.ok(value && !value.startsWith("--"), "missing cache directory");
      cacheDirectory = resolve(root, value);
    }
    else if (args[i] === "--cache-max-bytes") {
      cacheMaxBytes = Number(args[++i]);
      assert.ok(Number.isSafeInteger(cacheMaxBytes) && cacheMaxBytes >= 0, "invalid cache byte limit");
    }
    else if (args[i] === "--engine") engineKind = args[++i];
    else if (args[i] === "--compare-session") compareSession = resolve(root, args[++i]);
    else if (args[i] === "--shards") {
      shards = args[++i];
      assert.ok(shards, "missing shard count");
    }
    else if (args[i] === "--shard-record") shardRecord = resolve(root, args[++i]);
    else if (["--xetex-dir", "--out"].includes(args[i])) {
      const option = args[i], value = args[++i];
      assert.ok(value && !value.startsWith("--"), `missing value: ${option}`);
      if (option === "--xetex-dir") engineDirectory = resolve(root, value);
      else out = resolve(root, value);
    }
    else throw new Error(`unknown option: ${args[i]}`);
  }
  assert.ok(["session", "worker"].includes(engineKind), "unknown engine mode");
  assert.ok(!(judgeOnly && cacheDirectory), "judge-only cannot use the cache");
  if (cacheDirectory) assert.ok(cacheDirectory !== root && !cacheDirectory.startsWith(root + "/")
    && !root.startsWith(cacheDirectory + "/"), "cache must be outside the checkout");
  if (compareSession) assert.equal(engineKind, "worker", "PDF comparison requires worker mode");
  if (engineKind === "worker") reset = "A";
  if (writeGolden) assert.equal(shards, "1", "writing golden files requires --shards 1");
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length, "duplicate case id");
  if (onlyFile) {
    assert.equal(only, undefined, "use one case selection option");
    only = expandMarkerControls(cases, await readCaseFile(onlyFile));
  }
  const selected = new Set((only ?? cases.map(c => c.id)).flatMap(id => {
    const exact = cases.find(c => c.id === id);
    const matches = exact ? [exact] : cases.filter(c => c.id.startsWith(id));
    assert.ok(matches.length, `unknown case: ${id}`);
    return matches.map(c => c.id);
  }));

  const chosen = cases.filter(c => selected.has(c.id));
  let inputScope = { schemaVersion: 1, complete: false, engine: engineKind, reset,
    compareSession: Boolean(compareSession), cases: chosen.map(c => ({ id: c.id, source: assembleMatrixDocument(c) })) };
  const scopePath = resolve(out, "raw-matrix.json");
  if (shardRecord === undefined) {
    await mkdir(out, {recursive: true});
    await rm(resolve(out, "summary.json"), {force: true});
    if (judgeOnly) {
      const scope = JSON.parse(await readFile(scopePath, "utf8"));
      await validateJudgeInputs(scope, inputScope, id => resolve(out, id));
    } else await writeFile(scopePath, JSON.stringify(inputScope, null, 2) + "\n");
    if (!judgeOnly && engineKind === "session") await prepareCoreRuntimeView(resolve(root, "build/xetex/texmf-view"));
    const runInputs = await collectRunInputs({ root, engineKind, engineDirectory, scheduling: productionScheduling() });
    inputScope = { ...inputScope, runInputs, cases: await Promise.all(chosen.map(async c => {
      const source = assembleMatrixDocument(c);
      const parts = await keyParts({ root, engineKind, reset, c, source, runInputs });
      return { id: c.id, source, key: cacheKey(parts), parts };
    })) };
    if (judgeOnly) await validateJudgeInputs(JSON.parse(await readFile(scopePath, "utf8")), inputScope, id => resolve(out, id));
    else await writeFile(scopePath, JSON.stringify(inputScope, null, 2) + "\n");
    const cache = cacheDirectory ? await openCache(cacheDirectory, { maxBytes: cacheMaxBytes }) : null;
    const approved = Number(execFileSync(PYTHON, [resolve(root, "scripts/build-resources.py"),
      "limit", "matrix", shards], {encoding: "utf8"}));
    const count = resolveShardCount(shards, approved, approved);
    const pieces = partitionCases(chosen, count);
    console.log(`MATRIX shards=${pieces.length} approved=${approved} cases=${chosen.length}`);
    if (pieces.length < count) console.log("MATRIX fewer independent case groups than approved shards");
    const commands = pieces.map((piece, index) => [process.execPath, fileURLToPath(import.meta.url),
      "--engine", engineKind, "--reset", reset, "--xetex-dir", engineDirectory, "--out", out,
      "--only", piece.join(","), "--shards", "1", "--shard-record", resolve(out, ".shards", `${index}.json`),
      ...(compareSession ? ["--compare-session", compareSession] : []), ...(writeGolden ? ["--write-golden"] : []),
      ...(judgeOnly ? ["--judge-only"] : []),
      ...(cacheDirectory ? ["--cache", cacheDirectory, "--cache-max-bytes", String(cacheMaxBytes)] : [])]);
    let records;
    try { records = mergeShardRecords(chosen.map(c => c.id), await runShardProcesses(out, commands)); }
    finally { await cache?.evict(); }
    assert.ok(records.every(record => record.passed), "shard matrix failed");
    await writeFile(resolve(out, "summary.json"), JSON.stringify({engine: engineKind, reset, cases: records}, null, 2) + "\n");
    await writeFile(scopePath, JSON.stringify({ ...inputScope, complete: true }, null, 2) + "\n");
    await rm(resolve(out, ".shards"), {recursive: true});
    return;
  }
  assert.equal(dirname(shardRecord), resolve(out, ".shards"), "shard record must belong to the current output");
  assert.match(basename(shardRecord), /^[0-9]+\.json$/, "invalid shard record name");
  assert.equal(shards, "1", "a shard child must use one engine");
  const parentScope = JSON.parse(await readFile(scopePath, "utf8"));
  assert.equal(parentScope.runInputs.scheduling, hash(productionScheduling()), "production scheduling changed after key creation");
  const cache = cacheDirectory ? await openCache(cacheDirectory, { maxBytes: cacheMaxBytes }) : null;

  let allPass = false;
  let session;
  try {
    const getProducer = async () => session ??= await openProducer({ engineKind, reset, engineDirectory });
    const summaries = [];
    for (const c of cases.filter((c) => selected.has(c.id))) {
      assert.match(c.id, /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/);
      assert.ok(c.languages.includes(c.main), `main not mounted: ${c.id}`);
      assert.deepEqual(c.languages, order.filter((language) => c.languages.includes(language)));
      const source = assembleMatrixDocument(c);
      const directory = resolve(out, c.id);
      const parts = await keyParts({ root, engineKind, reset, c, source, runInputs: parentScope.runInputs });
      const key = cacheKey(parts), input = parentScope.cases.find(input => input.id === c.id);
      assert.equal(input?.key, key, `production input key changed: ${c.id}`);
      let raw;
      if (judgeOnly) {
        await validateJudgeInputs({ ...parentScope, cases: [input] }, {
          engine: engineKind, reset, compareSession: Boolean(compareSession), cases: [{ id: c.id, source, key }] }, () => directory);
        raw = await readRawOutput(directory);
      } else {
        raw = await produceRawCase(c, source, directory, { schemaVersion: 1, key, parts }, cache, getProducer);
      }
      let passed = false, failure = null;
      try {
        const referencePdf = compareSession && raw.result.status === "ok"
          ? await readFile(resolve(compareSession, c.id, "main.pdf")) : undefined;
        judgeRawOutput(c, source, raw, { engineKind, summaries, referencePdf });
        if (writeGolden && !c.nativeControlOnly) {
          assert.ok(typeof c.raw === "string", `missing raw input: ${c.id}`);
          const golden = resolve(root, "tests/xetex/golden");
          await mkdir(golden, { recursive: true });
          await writeFile(resolve(golden, c.id + ".tex"), source);
          await writeFile(resolve(golden, c.id + ".raw.tex"), c.raw);
          assert.equal(await readFile(resolve(golden, c.id + ".tex"), "utf8"),
            await readFile(resolve(directory, "main.tex"), "utf8"));
        }
        passed = true;
        console.log(`PASS ${c.id}`);
      } catch (error) {
        failure = error.stack ?? String(error);
        console.error(`FAIL ${c.id}: ${failure}`);
      }
      const record = matrixRecord(c, source, raw, passed, failure);
      await writeFile(resolve(directory, "result.json"), JSON.stringify(record, null, 2) + "\n");
      summaries.push(record);
    }
    await mkdir(out, { recursive: true });
    await writeFile(shardRecord, JSON.stringify(summaries, null, 2) + "\n");
    allPass = summaries.every((s) => s.passed);
  } catch (error) {
    console.error(error);
  } finally {
    await session?.close();
  }
  process.exit(allPass ? 0 : 1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch(error => { console.error(error); process.exit(1); });
}
