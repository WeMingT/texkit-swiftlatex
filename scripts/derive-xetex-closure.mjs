import assert from "node:assert/strict";
import { readFile, writeFile, mkdir, stat, copyFile, rm, rename } from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CASES } from "../tests/xetex/cases.mjs";
import { coreCorpusCases, assembleMatrixDocument, expectedRuntimeStatus,
  CORE_RUNTIME_EXCLUSIONS } from "../tests/xetex/matrix.mjs";
import { fileSha256, viewDigest, deriveInputKey, reuseDecision, DERIVE_OUTPUTS } from "../tests/xetex/input-digest.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const fontExtension = /\.(?:otf|ttf|ttc|pfb|pfa|tfm|ofm|vf|afm)$/i;
const latinFont = path => /^fonts\/opentype\/public\/lm\/[^/]+\.otf$/i.test(path)
  || path === "fonts/opentype/public/lm-math/latinmodern-math.otf";
const excludedPrefixes = ["tex/luatex/", "tex/lualatex/", "tex/platex/", "tex/uplatex/"];
const excludedPath = path => excludedPrefixes.some(prefix => path.startsWith(prefix));

function safePath(path) {
  assert.ok(path && !path.startsWith("/") && !/[\t\r\n\\]/.test(path)
    && path.split("/").every(part => part && part !== "." && part !== ".."),
  `unsafe relative path: ${path}`);
  return path;
}

export function mapCoreFile({ name, path, bytes, coreBytes, installed }) {
  safePath(name); safePath(path);
  assert.ok(!name.includes("/"), `non-flat core member: ${name}`);
  if (bytes.equals(coreBytes)) return path;
  const entry = installed[path];
  assert.ok(entry && entry.overridesCore === name
    && (entry.transform ? entry.outputSha256 : entry.sha256) === hash(bytes),
    `unregistered core difference: ${name} -> ${path}`);
  return "-";
}

function removeComments(source) {
  return source.split("\n").map(line => {
    for (let at = 0; at < line.length; at++) {
      if (line[at] !== "%") continue;
      let slashes = 0;
      for (let before = at - 1; before >= 0 && line[before] === "\\"; before--) slashes++;
      if (slashes % 2 === 0) return line.slice(0, at);
    }
    return line;
  }).join("\n");
}

export function staticDependencies(source) {
  const names = [];
  const pattern = /\\(RequirePackage(?:WithOptions)?|LoadClass)\s*(?:\[[^\]]*\]\s*)?\{([^}]*)\}/g;
  for (const match of removeComments(source).matchAll(pattern)) {
    for (const raw of match[2].split(",")) {
      const name = raw.trim();
      if (/^[a-zA-Z0-9_.-]+$/.test(name)) {
        names.push(name + (match[1] === "LoadClass" ? ".cls" : ".sty"));
      }
    }
  }
  return [...new Set(names)];
}

export function defaultMonospaceFontDependencies(source) {
  const declaration = /\\DeclareFontShape\s*\{TU\}\s*\{lmtt\}\s*\{b\}\s*\{n\}\s*\{\s*<->\s*\\UnicodeFontFile\{([a-zA-Z0-9_.-]+)\}\{\}\s*\}\s*\{\}/g;
  const matches = [...removeComments(source).matchAll(declaration)];
  assert.equal(matches.length, 1, "missing or ambiguous default TU/lmtt/b/n declaration");
  return [safePath(matches[0][1] + ".otf")];
}

export function validateFonts(paths, whitelist) {
  for (const path of whitelist) {
    safePath(path);
    assert.ok(latinFont(path), `font whitelist permits an unsupported font: ${path}`);
  }
  for (const path of paths) {
    safePath(path);
    if (!fontExtension.test(path)) continue;
    assert.ok(!/fandol/i.test(path), `forbidden font or metric: ${path}`);
    assert.ok(whitelist.has(path), `font is not whitelisted: ${path}`);
  }
}

export function recordedRuntimePaths(records, expected) {
  assert.equal(records.length, expected.length, "incomplete record matrix");
  const paths = new Set();
  for (let index = 0; index < records.length; index++) {
    const record = records[index], c = expected[index];
    assert.equal(record.id, c.id, "record case identity mismatch");
    assert.ok(record.passed, `record matrix failed: ${c.id}`);
    assert.equal(record.result.status, expectedRuntimeStatus(c.expect));
    for (const applet of ["xetex", "xdvipdfmx"]) {
      assert.ok(Array.isArray(record.result.opened[applet]), `missing file records: ${c.id}/${applet}`);
      if (!["ok", "limitation"].includes(c.expect.status)) continue;
      for (const path of record.result.opened[applet]) {
        const prefix = "/texlive/texmf-dist/";
        if (!path.startsWith(prefix) || path === prefix + "ls-R") continue;
        const relative = safePath(path.slice(prefix.length));
        assert.ok(!excludedPath(relative), `excluded engine-specific path opened: ${c.id}/${applet}: ${relative}`);
        assert.ok(!CORE_RUNTIME_EXCLUSIONS.includes(relative), `unsupported runtime dependency: ${relative}`);
        paths.add(relative);
      }
    }
  }
  return paths;
}

async function readList(path) {
  return (await readFile(path, "utf8")).split("\n")
    .map(line => line.split("#")[0].trim()).filter(Boolean);
}

async function main() {
  const args = process.argv.slice(2);
  let mode, shards = "auto";
  for (let index = 0; index < args.length; index++) {
    if (["--reuse", "--require-reuse"].includes(args[index]) && mode === undefined) mode = args[index];
    else if (args[index] === "--shards" && args[index + 1]) shards = args[++index];
    else throw new Error("usage: derive-xetex-closure.mjs [--reuse | --require-reuse] [--shards auto|N]");
  }
  assert.ok(shards === "auto" || /^[1-9][0-9]*$/.test(shards), "invalid shard count");
  const texlive = process.env.TEXLIVE_ROOT ?? resolve(process.env.HOME, "texlive/2025");
  const view = resolve(root, "build/xetex/texmf-view");
  const output = resolve(root, "build/cjk/closure-record");
  const reportDirectory = resolve(root, "build/cjk");
  const recordPath = resolve(reportDirectory, "derive-record.json");
  const python = process.env.TEXKIT_PYTHON ?? "python3";
  const coreTool = resolve(root, "tests/xetex/test_core_inputs.py");
  const index = () => execFileSync(resolve(texlive, "bin/x86_64-linux/mktexlsr"), [view], { stdio: "inherit" });
  const outputDigests = async () => {
    const values = {};
    for (const path of DERIVE_OUTPUTS) values[path] = await fileSha256(resolve(root, path));
    return values;
  };
  if (mode) {
    let record, input, decision;
    try {
      try { record = JSON.parse(await readFile(recordPath, "utf8")); }
      catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
      input = await deriveInputKey(root, texlive);
      decision = reuseDecision(record, { key: input.key, view: await viewDigest(root), outputs: await outputDigests() });
    } catch (error) {
      decision = { action: "derive", reason: "inputs or record unavailable: " + error.message };
    }
    if (decision.action !== "derive") {
      if (decision.action === "transform") {
        for (const path of CORE_RUNTIME_EXCLUSIONS) await rm(resolve(view, path), { force: true });
        execFileSync(python, [coreTool, "--apply-generated-map"], { stdio: "inherit" });
      }
      execFileSync(python, [coreTool, "--verify-generated-map"], { stdio: "inherit" });
      index();
      assert.equal(await viewDigest(root), record.viewAfter, "reused view checksum differs");
      console.log(`REUSE derivation ${input.key.slice(0, 12)}`);
      return;
    }
    if (mode === "--require-reuse") {
      console.log(`REUSE REFUSED (${decision.reason})`);
      process.exitCode = 1;
      return;
    }
    console.log(`DERIVE (${decision.reason})`);
  }
  const installed = JSON.parse(await readFile(resolve(root, "config/xetex/installed-state.json")));
  await mkdir(reportDirectory, { recursive: true });
  // A complete derivation starts from the installed view, even after an
  // interrupted matrix has changed the previous generated view.
  execFileSync(process.execPath, [resolve(root, "tests/xetex/texmf-view.mjs")], { stdio: "inherit" });
  const input = await deriveInputKey(root, texlive);
  const viewBefore = await viewDigest(root);
  for (const [path, entry] of Object.entries(installed)) {
    safePath(path);
    if (entry.transform) {
      assert.equal(path, "fonts/map/pdftex/updmap/pdftex.map");
      assert.equal(entry.transform, "trim-font-map-v1");
      const source = resolve(root, "build/xetex/map-sources/pdftex.map");
      assert.equal(hash(await readFile(source)), entry.sha256, "frozen font map source checksum");
      await copyFile(source, resolve(view, path));
    }
    assert.equal(hash(await readFile(resolve(view, path))), entry.sha256, `installed-state checksum: ${path}`);
  }

  const sourceOutput = resolve(reportDirectory, "closure-record-full-map");
  execFileSync(process.execPath, [resolve(root, "tests/xetex/matrix.mjs"),
    "--reset", "A", "--out", sourceOutput, "--shards", shards], { stdio: "inherit" });
  const summary = JSON.parse(await readFile(resolve(sourceOutput, "summary.json")));
  const expected = [...CASES, ...await coreCorpusCases()];
  assert.equal(summary.cases.length, expected.length, "incomplete record matrix");
  assert.deepEqual(summary.cases.map(c => c.id), expected.map(c => c.id));
  for (let index = 0; index < expected.length; index++) {
    assert.equal(summary.cases[index].sourceSha256, hash(expected[index].raw ?? expected[index].body),
      `record matrix source drift: ${expected[index].id}`);
    assert.equal(summary.cases[index].documentSha256, hash(assembleMatrixDocument(expected[index])),
      `record matrix wrapper drift: ${expected[index].id}`);
  }
  assert.ok(summary.cases.every(c => c.passed), "record matrix failed");
  const paths = recordedRuntimePaths(summary.cases, expected);
  const recordedPaths = paths.size;
  const excludedPaths = new Set();
  const excludedStaticDependencies = [];
  const packages = await readList(resolve(root, "config/xetex/closure-packages.txt"));
  const database = (await readFile(resolve(texlive, "tlpkg/texlive.tlpdb"), "utf8")).split(/\n\s*\n/);
  for (const name of packages) {
    assert.match(name, /^[a-zA-Z0-9_.-]+$/);
    const block = database.find(block => block.split("\n").includes(`name ${name}`));
    assert.ok(block, `unknown TeX Live package: ${name}`);
    let runfiles = false;
    for (const line of block.split("\n")) {
      if (!line.startsWith(" ")) { runfiles = line.startsWith("runfiles "); continue; }
      if (runfiles && line.trim().startsWith("texmf-dist/")) {
        const path = safePath(line.trim().slice(11));
        if (excludedPath(path)) excludedPaths.add(path);
        else paths.add(path);
      }
    }
  }

  const kpse = resolve(texlive, "bin/x86_64-linux/kpsewhich");
  const cache = new Map();
  const missing = new Set();
  function locate(name, program) {
    const key = `${program}:${name}`;
    if (!cache.has(key)) {
      const result = spawnSync(kpse, [`--progname=${program}`, name], { encoding: "utf8" });
      if (result.error) throw result.error;
      let path = null;
      if (result.status === 0) {
        const absolute = result.stdout.trim();
        const prefixes = [resolve(texlive, "texmf-dist") + "/", resolve(texlive, "texmf-var") + "/"];
        const prefix = prefixes.find(prefix => absolute.startsWith(prefix));
        assert.ok(prefix, `resolution outside TeX Live trees: ${name}`);
        path = safePath(absolute.slice(prefix.length));
      }
      cache.set(key, path);
    }
    return cache.get(key);
  }
  // Default text shapes are runtime inputs even when only a negative case opens them.
  const fontSourcePath = "tex/latex/base/tulmtt.fd";
  const fontSource = await readFile(resolve(view, fontSourcePath), "utf8");
  const staticFontDependencies = [];
  for (const name of defaultMonospaceFontDependencies(fontSource)) {
    const path = locate(name, "xelatex");
    assert.ok(path && latinFont(path), `unresolved default monospace font: ${name}`);
    paths.add(path);
    staticFontDependencies.push({ path, introducedBy: fontSourcePath,
      declaration: "TU/lmtt/b/n", sourceSha256: hash(Buffer.from(fontSource)) });
  }
  const queue = [...paths];
  for (let index = 0; index < queue.length; index++) {
    const path = queue[index];
    assert.ok((await stat(resolve(view, path))).isFile(), `missing view file: ${path}`);
    if (!/\.(?:sty|cls|def|cfg)$/i.test(path)) continue;
    for (const name of staticDependencies(await readFile(resolve(view, path), "utf8"))) {
      const found = locate(name, "xelatex");
      if (!found) { missing.add(name); continue; }
      if (excludedPath(found)) {
        excludedPaths.add(found);
        excludedStaticDependencies.push({ path: found, introducedBy: path, dependency: name });
        continue;
      }
      if (!paths.has(found)) { paths.add(found); queue.push(found); }
    }
  }

  const core = JSON.parse(execFileSync(process.env.TEXKIT_PYTHON ?? "python3",
    [resolve(root, "tests/xetex/test_core_inputs.py"), "--core-members"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
  for (const path of CORE_RUNTIME_EXCLUSIONS)
    assert.ok(!paths.has(path), `unsupported dependency introduced by static closure: ${path}`);
  execFileSync(process.env.TEXKIT_PYTHON ?? "python3",
    [resolve(root, "tests/xetex/test_core_inputs.py"), "--generate-map"],
    { input: JSON.stringify([...paths].sort()), stdio: ["pipe", "inherit", "inherit"] });
  execFileSync(process.execPath, [resolve(root, "tests/xetex/matrix.mjs"),
    "--reset", "A", "--out", output, "--shards", shards], { stdio: "inherit" });
  const trimmed = JSON.parse(await readFile(resolve(output, "summary.json")));
  const viewAfter = await viewDigest(root);
  assert.deepEqual(trimmed.cases.map(c => c.id), summary.cases.map(c => c.id));
  const mapComparison = [];
  const tfmNames = new Set(JSON.parse(await readFile(resolve(reportDirectory, "map-report.json"))).tfmNames);
  for (let index = 0; index < summary.cases.length; index++) {
    const before = summary.cases[index], after = trimmed.cases[index];
    assert.ok(after.passed, `trimmed map matrix failed: ${after.id}`);
    assert.equal(after.result.status, before.result.status, `map status differs: ${after.id}`);
    if (after.result.status === "ok") {
      for (const name of ["main.tex", "main.pdf", "main.svg"]) {
        assert.deepEqual(await readFile(resolve(sourceOutput, after.id, name)),
          await readFile(resolve(output, after.id, name)), `map output differs: ${after.id}/${name}`);
      }
    }
    for (const records of Object.values(after.result.opened)) {
      for (const path of records) {
        if (path.endsWith(".tfm")) assert.ok(tfmNames.has(path.split("/").at(-1)), `new TFM after trim: ${path}`);
      }
    }
    const maps = result => Object.fromEntries(Object.entries(result.opened).map(([applet, paths]) =>
      [applet, paths.filter(path => path.endsWith(".map"))]));
    mapComparison.push({ id: after.id, status: after.result.status,
      outputsIdentical: after.result.status === "ok", openedMapPathsBefore: maps(before.result),
      openedMapPathsAfter: maps(after.result) });
  }
  await writeFile(resolve(reportDirectory, "map-matrix-comparison.json"), JSON.stringify(mapComparison, null, 2) + "\n");
  const mappingRecords = [];
  const mapping = [];
  for (const entry of core.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const path = locate(entry.name, "pdflatex");
    assert.ok(path, `unresolved core member: ${entry.name}`);
    const mapped = mapCoreFile({ name: entry.name, path, installed,
      bytes: await readFile(resolve(view, path)), coreBytes: Buffer.from(entry.bytes, "base64") });
    mapping.push(`${entry.name}\t${mapped}`);
    mappingRecords.push({ name: entry.name, path, mapped });
    if (mapped === "-") paths.add(path);
    else paths.delete(path);
  }
  execFileSync(process.env.TEXKIT_PYTHON ?? "python3",
    [resolve(root, "tests/xetex/test_core_inputs.py"), "--verify-core-mapping"],
    { input: JSON.stringify(mappingRecords), stdio: ["pipe", "inherit", "inherit"] });
  const whitelist = new Set(await readList(resolve(root, "config/xetex/font-whitelist.txt")));
  const report = { cases: summary.cases.length, recordedPaths, closurePaths: paths.size,
    coreMembers: core.length, packages, missingStaticDependencies: [...missing].sort(),
    excludedPaths: [...excludedPaths].sort(), excludedStaticDependencies, staticFontDependencies };
  await writeFile(resolve(reportDirectory, "xetex-closure-report.json"), JSON.stringify(report, null, 2) + "\n");
  validateFonts(paths, whitelist);
  for (const path of CORE_RUNTIME_EXCLUSIONS)
    assert.ok(!paths.has(path), `unsupported dependency in release closure: ${path}`);
  assert.ok(paths.has("tex/latex/ctex/fontset/ctex-fontset-fandol.def"), "missing ctex default fontset configuration");
  await writeFile(resolve(root, "closure/xetex-closure-list.txt"), [...paths].sort().join("\n") + "\n");
  await writeFile(resolve(root, "closure/xetex-core-paths.tsv"), mapping.join("\n") + "\n");
  execFileSync(process.env.TEXKIT_PYTHON ?? "python3",
    [resolve(root, "tests/xetex/test_core_inputs.py"), "--verify-generated-map"], { stdio: "inherit" });
  assert.equal(await viewDigest(root), viewAfter, "derived view changed during verification");
  const record = { schemaVersion: 1, inputKey: input.key, parts: input.parts,
    viewBefore, viewAfter, outputs: await outputDigests() };
  const temporary = recordPath + ".tmp-" + process.pid;
  await writeFile(temporary, JSON.stringify(record, null, 2) + "\n");
  await rename(temporary, recordPath);
  console.log(`PASS XeTeX closure: ${paths.size} delta paths; ${core.length} core mappings`);
  console.log(JSON.stringify(report));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
