import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, copyFile, chmod, access } from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fileSha256, treeDigest, trackedDigest, viewDigest, deriveInputKey, reuseDecision } from "./input-digest.mjs";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => createHash("sha256").update(value).digest("hex");
const outputs = ["closure/xetex-closure-list.txt", "closure/xetex-core-paths.tsv",
  "build/cjk/map-report.json", "build/cjk/xetex-closure-report.json", "build/cjk/map-matrix-comparison.json"];
const inputFiles = ["build/xetex/xetex.js", "build/xetex/xetex.wasm", "build/xetex/xelatex.fmt",
  "build/xetex/map-sources/pdftex.map", "build/cjk/fonts-zh-hans.tar.gz", "build/cjk/fonts-zh-hant.tar.gz",
  "build/cjk/fonts-ja.tar.gz", "build/cjk/fonts-ko.tar.gz", "src/engine-v2/texfiles.tar.gz",
  "src/engine-v2/pdftocairo.js"];
const trackedFiles = ["config/xetex/input.json", "tests/xetex/input.mjs", "tests/corpus/input.tex",
  "tests/spike-corpus/input.tex", "scripts/input.sh", "closure/input.txt", "toolchain.lock.json"];
const mapPath = "fonts/map/pdftex/updmap/pdftex.map";
const excluded = ["fonts/tfm/public/latex-fonts/line10.tfm", "fonts/type1/public/amsfonts/latxfont/line10.pfb",
  "tex/latex/cancel/cancel.sty"];

async function put(root, path, bytes) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), bytes);
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "derive-reuse-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const path of [...trackedFiles, ...inputFiles]) await put(root, path, path);
  await put(root, "build/xetex/fonts/font.otf", "font");
  await put(root, "texlive/tlpkg/texlive.tlpdb", "database");
  await put(root, "build/xetex/texmf-view/entry.tex", "view");
  for (const path of outputs) await put(root, path, "output");
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["-C", root, "add", "--", ...trackedFiles, ...outputs.slice(0, 2)]);
  return root;
}

function decisionRecord() {
  return { schemaVersion: 1, inputKey: "1".repeat(64), parts: {},
    viewBefore: "2".repeat(64), viewAfter: "3".repeat(64),
    outputs: Object.fromEntries(outputs.map(path => [path, "4".repeat(64)])) };
}

test("key changes for every input part", async t => {
  const root = await fixture(t);
  const original = await deriveInputKey(root, join(root, "texlive"));
  for (const path of [...trackedFiles, ...inputFiles, "build/xetex/fonts/font.otf", "texlive/tlpkg/texlive.tlpdb"]) {
    const bytes = await readFile(join(root, path));
    await put(root, path, Buffer.concat([bytes, Buffer.from("changed")]));
    assert.notEqual((await deriveInputKey(root, join(root, "texlive"))).key, original.key, path);
    await put(root, path, bytes);
  }
});

test("key ignores derivation outputs", async t => {
  const root = await fixture(t);
  const original = await deriveInputKey(root, join(root, "texlive"));
  for (const path of [...outputs, "build/cjk/derive-record.json"]) {
    await put(root, path, "changed output");
    assert.equal((await deriveInputKey(root, join(root, "texlive"))).key, original.key, path);
  }
});

test("tracked digest notices additions and rejects links", async t => {
  const root = await fixture(t);
  const before = trackedDigest(root, ["scripts/"], []);
  await put(root, "scripts/added.sh", "additional input");
  execFileSync("git", ["-C", root, "add", "--", "scripts/added.sh"]);
  assert.notEqual(trackedDigest(root, ["scripts/"], []), before);
  await symlink("input.sh", join(root, "scripts/link.sh"));
  execFileSync("git", ["-C", root, "add", "--", "scripts/link.sh"]);
  assert.throws(() => trackedDigest(root, ["scripts/"], []), /link/i);
});

test("file and tree digests use content and sorted relative paths", async t => {
  const root = await fixture(t);
  await put(root, "digest/z", "abc");
  await put(root, "digest/a", "abc");
  assert.equal(await fileSha256(join(root, "digest/a")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  const rows = "a\tba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad\nz\tba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad\n";
  assert.equal(await treeDigest(join(root, "digest"), { exclude: [] }), hash(rows));
});

test("tree digest rejects symlinks including excluded paths", async t => {
  const root = await fixture(t);
  await symlink("entry.tex", join(root, "build/xetex/texmf-view/ls-R"));
  await assert.rejects(viewDigest(root), /link/i);
});

test("view digest excludes only the generated root index", async t => {
  const root = await fixture(t);
  const before = await viewDigest(root);
  await put(root, "build/xetex/texmf-view/ls-R", "old index");
  assert.equal(await viewDigest(root), before);
  await put(root, "build/xetex/texmf-view/sub/ls-R", "nested input");
  assert.notEqual(await viewDigest(root), before);
});

test("reuse decision accepts only known views and the complete output set", () => {
  const record = decisionRecord();
  const current = { key: record.inputKey, view: record.viewAfter, outputs: { ...record.outputs } };
  assert.equal(reuseDecision(record, current).action, "reuse");
  assert.equal(reuseDecision(record, { ...current, view: record.viewBefore }).action, "transform");
  assert.equal(reuseDecision(null, current).action, "derive");
  assert.equal(reuseDecision(record, { ...current, key: "5".repeat(64) }).action, "derive");
  assert.equal(reuseDecision(record, { ...current, view: "6".repeat(64) }).action, "derive");
  for (const path of outputs) {
    assert.equal(reuseDecision(record, { ...current, outputs: { ...current.outputs, [path]: "7".repeat(64) } }).action, "derive");
    const incomplete = structuredClone(record);
    delete incomplete.outputs[path];
    assert.equal(reuseDecision(incomplete, current).action, "derive");
  }
  assert.equal(reuseDecision({ ...record, schemaVersion: 2 }, current).action, "derive");
  assert.equal(reuseDecision({ ...record, outputs: { ...record.outputs, "other.json": "8".repeat(64) } }, current).action, "derive");
});

async function cliFixture(t) {
  const root = await fixture(t);
  for (const path of ["scripts/derive-xetex-closure.mjs", "tests/xetex/input-digest.mjs", "tests/xetex/texmf-view.mjs"])
    await copyFile(join(repository, path), join(root, path));
  await put(root, "tests/xetex/cases.mjs", 'export const CASES=[{id:"control",body:"source",expect:{status:"ok"}}];\n');
  const matrix = [
    'import {readFile,writeFile,mkdir,rm,access,appendFile} from "node:fs/promises";',
    'import {execFileSync} from "node:child_process";',
    'import {createHash} from "node:crypto";',
    'import {resolve,dirname} from "node:path";',
    'import {fileURLToPath} from "node:url";',
    'export const CORE_RUNTIME_EXCLUSIONS='+JSON.stringify(excluded)+';',
    'export const coreCorpusCases=async()=>[];',
    'export const assembleMatrixDocument=c=>c.body;',
    'export const expectedRuntimeStatus=e=>e.status;',
    'const root=resolve(dirname(fileURLToPath(import.meta.url)),"../..");',
    'if(process.argv[1]===fileURLToPath(import.meta.url)){',
    'const view=resolve(root,"build/xetex/texmf-view");',
    'const map=await readFile(resolve(view,'+JSON.stringify(mapPath)+'),"utf8");',
    'const present=await access(resolve(view,CORE_RUNTIME_EXCLUSIONS[0])).then(()=>true,()=>false);',
    'await appendFile(resolve(root,"matrix-trace.jsonl"),JSON.stringify({map,present})+"\\n");',
    'for(const path of CORE_RUNTIME_EXCLUSIONS)await rm(resolve(view,path),{force:true});',
    'execFileSync(resolve(process.env.TEXLIVE_ROOT,"bin/x86_64-linux/mktexlsr"),[view]);',
    'const out=process.argv[process.argv.indexOf("--out")+1];await mkdir(resolve(out,"control"),{recursive:true});',
    'for(const name of ["main.tex","main.pdf","main.svg"])await writeFile(resolve(out,"control",name),"source");',
    'const digest=createHash("sha256").update("source").digest("hex");',
    'const record={id:"control",passed:true,sourceSha256:digest,documentSha256:digest,result:{status:"ok",opened:{xetex:["/texlive/texmf-dist/tex/latex/ctex/fontset/ctex-fontset-fandol.def"],xdvipdfmx:[]}}};',
    'await writeFile(resolve(out,"summary.json"),JSON.stringify({cases:[record]}));}',
  ].join("\n");
  await put(root, "tests/xetex/matrix.mjs", matrix);
  await put(root, "tests/xetex/test_core_inputs.py", [
    'from pathlib import Path', 'import json,sys', 'r=Path(__file__).resolve().parents[2]',
    'target=r/"build/xetex/texmf-view"/'+JSON.stringify(mapPath),
    'report=r/"build/cjk/map-report.json"',
    'if "--core-members" in sys.argv: print("[]")',
    'elif "--generate-map" in sys.argv:',
    ' json.load(sys.stdin);target.write_text("TRIM\\n");report.write_text(json.dumps({"tfmNames":[]}))',
    'elif "--apply-generated-map" in sys.argv: target.write_text("TRIM\\n")',
    'elif "--verify-generated-map" in sys.argv: assert target.read_text()=="TRIM\\n" and json.loads(report.read_text())=={"tfmNames":[]}',
  ].join("\n"));
  await put(root, "config/xetex/installed-state.json", JSON.stringify({[mapPath]:{transform:"trim-font-map-v1",sha256:hash("FULL\n")}}));
  await put(root, "config/xetex/map-options.json", JSON.stringify({path:mapPath,transform:"trim-font-map-v1",sourceSha256:hash("FULL\n")}));
  await put(root, "config/xetex/closure-packages.txt", "");
  await put(root, "config/xetex/font-whitelist.txt", "fonts/opentype/public/lm/lmmonolt10-bold.otf\n");
  await put(root, "texlive/tlpkg/texlive.tlpdb", ["collection-langcjk", "collection-langchinese", "collection-langjapanese", "collection-langkorean"].map(n=>"name "+n).join("\n\n"));
  await put(root, "texlive/texmf-var/"+mapPath, "FULL\n");
  await put(root, "build/xetex/map-sources/pdftex.map", "FULL\n");
  await put(root, "texlive/texmf-dist/fonts/opentype/public/lm/lmmonolt10-bold.otf", "font");
  await put(root, "texlive/texmf-dist/tex/latex/base/tulmtt.fd", String.raw`\DeclareFontShape{TU}{lmtt}{b}{n}{<->\UnicodeFontFile{lmmonolt10-bold}{}}{}`);
  await put(root, "texlive/texmf-dist/tex/latex/ctex/fontset/ctex-fontset-fandol.def", "fontset");
  for (const path of excluded) await put(root, "texlive/texmf-dist/"+path, "excluded runtime input");
  await put(root, "texlive/bin/x86_64-linux/kpsewhich", '#!/bin/sh\nprintf "%s/texmf-dist/fonts/opentype/public/lm/lmmonolt10-bold.otf\\n" "$TEXLIVE_ROOT"\n');
  await put(root, "texlive/bin/x86_64-linux/mktexlsr", '#!/bin/sh\nprintf "fresh index\\n" > "$1/ls-R"\n');
  for (const name of ["kpsewhich", "mktexlsr"]) await chmod(join(root, "texlive/bin/x86_64-linux", name), 0o755);
  const paths=["scripts/derive-xetex-closure.mjs","tests/xetex/input-digest.mjs","tests/xetex/texmf-view.mjs",
    "tests/xetex/cases.mjs","tests/xetex/matrix.mjs","tests/xetex/test_core_inputs.py","config/xetex/installed-state.json",
    "config/xetex/map-options.json","config/xetex/closure-packages.txt","config/xetex/font-whitelist.txt"];
  execFileSync("git", ["-C", root, "add", "--", ...paths]);
  const env={...process.env,TEXLIVE_ROOT:join(root,"texlive")};
  const built=spawnSync(process.execPath,[join(root,"tests/xetex/texmf-view.mjs")],{env,encoding:"utf8"});
  assert.equal(built.status,0,built.stderr);
  return {root,env,pristine:await viewDigest(root)};
}

function runCli(f, args=[]) {
  return spawnSync(process.execPath,[join(f.root,"scripts/derive-xetex-closure.mjs"),...args],{env:f.env,encoding:"utf8"});
}

test("full derivation restores a pristine view before recording", async t => {
  for (const state of ["after","interrupted"]) {
    const f=await cliFixture(t);
    await put(f.root,"build/xetex/texmf-view/"+mapPath,"TRIM\n");
    await rm(join(f.root,"build/xetex/texmf-view",excluded[0]));
    if(state==="interrupted")await put(f.root,"build/xetex/texmf-view/unexpected.tex","partial");
    const result=runCli(f);
    assert.equal(result.status,0,result.stdout+result.stderr);
    const record=JSON.parse(await readFile(join(f.root,"build/cjk/derive-record.json")));
    assert.equal(record.viewBefore,f.pristine);
    assert.notEqual(record.viewBefore,record.viewAfter);
    assert.deepEqual(Object.keys(record.outputs).sort(),[...outputs].sort());
    const trace=(await readFile(join(f.root,"matrix-trace.jsonl"),"utf8")).trim().split("\n").map(JSON.parse);
    assert.deepEqual(trace,[{map:"FULL\n",present:true},{map:"TRIM\n",present:false}]);
  }
});

test("require-reuse rejects a changed key without running or changing the view", async t => {
  const f=await cliFixture(t);
  const result=runCli(f);assert.equal(result.status,0,result.stdout+result.stderr);
  const path=join(f.root,"build/cjk/derive-record.json");
  const record=JSON.parse(await readFile(path));record.inputKey="0".repeat(64);
  await writeFile(path,JSON.stringify(record));
  const before=await viewDigest(f.root),trace=await readFile(join(f.root,"matrix-trace.jsonl"));
  const refused=runCli(f,["--require-reuse"]);
  assert.equal(refused.status,1,refused.stdout+refused.stderr);
  assert.match(refused.stdout+refused.stderr,/REUSE REFUSED/);
  assert.doesNotMatch(refused.stdout+refused.stderr,/DERIVE \(/);
  assert.equal(await viewDigest(f.root),before);
  assert.deepEqual(await readFile(join(f.root,"matrix-trace.jsonl")),trace);
  console.log("CLI key invalidation evidence: "+refused.stdout.trim());
});

test("require-reuse transforms pristine input and preserves evidence", async t => {
  const f=await cliFixture(t);let result=runCli(f);assert.equal(result.status,0,result.stdout+result.stderr);
  const trace=await readFile(join(f.root,"matrix-trace.jsonl"));
  const report=await readFile(join(f.root,"build/cjk/map-report.json"));
  result=spawnSync(process.execPath,[join(f.root,"tests/xetex/texmf-view.mjs")],{env:f.env,encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  result=runCli(f,["--require-reuse"]);assert.equal(result.status,0,result.stdout+result.stderr);
  assert.match(result.stdout,/REUSE derivation/);
  assert.deepEqual(await readFile(join(f.root,"matrix-trace.jsonl")),trace);
  assert.deepEqual(await readFile(join(f.root,"build/cjk/map-report.json")),report);
  await put(f.root,"build/xetex/texmf-view/ls-R","bad index");
  result=runCli(f,["--require-reuse"]);assert.equal(result.status,0,result.stdout+result.stderr);
  assert.equal(await readFile(join(f.root,"build/xetex/texmf-view/ls-R"),"utf8"),"fresh index\n");
});

test("require-reuse rejects an unknown view before transforming it", async t => {
  const f=await cliFixture(t);const first=runCli(f);assert.equal(first.status,0,first.stdout+first.stderr);
  await put(f.root,"build/xetex/texmf-view/unexpected.tex","partial");
  const before=await viewDigest(f.root),trace=await readFile(join(f.root,"matrix-trace.jsonl"));
  const result=runCli(f,["--require-reuse"]);
  assert.equal(result.status,1,result.stdout+result.stderr);assert.match(result.stdout+result.stderr,/REUSE REFUSED/);
  assert.equal(await viewDigest(f.root),before);assert.deepEqual(await readFile(join(f.root,"matrix-trace.jsonl")),trace);
  const derived=runCli(f,["--reuse"]);assert.equal(derived.status,0,derived.stdout+derived.stderr);
  assert.match(derived.stdout,/DERIVE \(/);
  const record=JSON.parse(await readFile(join(f.root,"build/cjk/derive-record.json")));
  assert.equal(record.viewBefore,f.pristine);
  const records=(await readFile(join(f.root,"matrix-trace.jsonl"),"utf8")).trim().split("\n").map(JSON.parse);
  assert.deepEqual(records.slice(-2),[{map:"FULL\n",present:true},{map:"TRIM\n",present:false}]);
});

test("inconsistent map evidence is never overwritten for reuse", async t => {
  const f=await cliFixture(t);const first=runCli(f);assert.equal(first.status,0,first.stdout+first.stderr);
  const report=join(f.root,"build/cjk/map-report.json");await writeFile(report,"inconsistent evidence\n");
  const recordPath=join(f.root,"build/cjk/derive-record.json");
  const record=JSON.parse(await readFile(recordPath));record.outputs["build/cjk/map-report.json"]=await fileSha256(report);
  await writeFile(recordPath,JSON.stringify(record));
  const result=runCli(f,["--require-reuse"]);assert.equal(result.status,1,result.stdout+result.stderr);
  assert.equal(await readFile(report,"utf8"),"inconsistent evidence\n");
});
