import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { lstat, readFile, readdir, realpath, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const validHash = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const safe = path => assert.ok(path && !/[\t\r\n\\]/.test(path), "unsafe digest path");

export const DERIVE_OUTPUTS = [
  "closure/xetex-closure-list.txt", "closure/xetex-core-paths.tsv",
  "build/cjk/map-report.json", "build/cjk/xetex-closure-report.json", "build/cjk/map-matrix-comparison.json",
];

export async function fileSha256(path) {
  const info = await lstat(path);
  assert.ok(!info.isSymbolicLink(), "symbolic link in digest input: " + path);
  assert.ok(info.isFile(), "digest input is not a regular file: " + path);
  return hash(await readFile(path));
}

export async function treeDigest(dir, { exclude = [] } = {}) {
  const root = await lstat(dir);
  assert.ok(!root.isSymbolicLink(), "symbolic link in digest tree: " + dir);
  assert.ok(root.isDirectory(), "digest tree is not a directory: " + dir);
  const rows = [];
  async function walk(path, prefix = "") {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const relative = prefix + entry.name;
      safe(relative);
      const source = join(path, entry.name);
      const info = await lstat(source);
      assert.ok(!info.isSymbolicLink(), "symbolic link in digest tree: " + relative);
      if (info.isDirectory()) await walk(source, relative + "/");
      else {
        assert.ok(info.isFile(), "special file in digest tree: " + relative);
        if (!exclude.some(value => relative === value || relative.startsWith(value.replace(/\/$/, "") + "/")))
          rows.push([relative, await fileSha256(source)]);
      }
    }
  }
  await walk(dir);
  rows.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return hash(rows.map(([path, sha]) => path + "\t" + sha + "\n").join(""));
}

export function trackedDigest(root, prefixes, excludes = []) {
  const files = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
  assert.equal(files.length, new Set(files).size, "ambiguous tracked file inventory");
  const selected = files.filter(path => prefixes.some(prefix => prefix.endsWith("/") ? path.startsWith(prefix) : path === prefix)
    && !excludes.includes(path)).sort();
  return hash(selected.map(path => {
    safe(path);
    const source = join(root, path);
    const info = lstatSync(source);
    assert.ok(!info.isSymbolicLink(), "symbolic link in tracked input: " + path);
    assert.ok(info.isFile(), "tracked input is not a regular file: " + path);
    return path + "\t" + hash(readFileSync(source)) + "\n";
  }).join(""));
}

export const viewDigest = root => treeDigest(join(root, "build/xetex/texmf-view"), { exclude: ["ls-R"] });

// Compute the installed view's expected bytes without materializing or
// modifying it. Keep the selection identical to texmf-view.mjs.
export async function pristineView(root, texliveRoot) {
  const source = await realpath(join(texliveRoot, "texmf-dist"));
  const tlpdb = await readFile(join(texliveRoot, "tlpkg/texlive.tlpdb"), "utf8");
  const collections = new Set(["collection-langcjk", "collection-langchinese",
    "collection-langjapanese", "collection-langkorean"]);
  const packages = new Map();
  for (const block of tlpdb.split(/\n\s*\n/)) {
    const name = block.match(/^name (\S+)/m)?.[1];
    if (name) packages.set(name, {
      dependencies: [...block.matchAll(/^depend (\S+)/gm)].map(m => m[1]),
      files: [...block.matchAll(/^\s+(?:RELOC\/)?texmf-dist\/(fonts\/type1\/\S+)/gm)].map(m => m[1]),
    });
  }
  const seen = new Set(), excludedType1 = new Set();
  function visit(name) {
    if (name.startsWith("collection-") && !collections.has(name)) return;
    if (seen.has(name)) return;
    seen.add(name);
    const entry = packages.get(name);
    if (!entry) return;
    for (const path of entry.files) excludedType1.add(path);
    if (collections.has(name)) for (const dependency of entry.dependencies) visit(dependency);
  }
  for (const name of collections) {
    assert.ok(packages.has(name), "missing collection: " + name);
    visit(name);
  }
  const latin = path => /^fonts\/opentype\/public\/lm\/[^/]+\.otf$/.test(path)
    || path === "fonts/opentype/public/lm-math/latinmodern-math.otf";
  const rows = new Map(), excludedFonts = [];
  let files = 0;
  async function walk(directory, prefix = "") {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = prefix + entry.name;
      safe(path);
      const from = join(directory, entry.name);
      if (entry.isDirectory()) { await walk(from, path + "/"); continue; }
      if (path === "ls-R") continue;
      if ((path.startsWith("fonts/opentype/") && !latin(path)) || path.startsWith("fonts/truetype/")
        || excludedType1.has(path) || (/\.(otf|ttf|ttc)$/i.test(path) && !latin(path))) {
        excludedFonts.push(path); continue;
      }
      const fontFile = path.startsWith("fonts/") && /\.(otf|ttf|ttc|pfb|pfa|t42|tfm|ofm|vf)$/i.test(path);
      assert.ok(!(fontFile && /fandol/i.test(path)), "unexpected font: " + path);
      const actual = entry.isSymbolicLink() ? await realpath(from) : from;
      assert.ok(actual.startsWith(source + sep), "file outside source tree: " + path);
      assert.ok((await stat(actual)).isFile(), "not a regular file: " + path);
      rows.set(path, await fileSha256(actual));
      files++;
    }
  }
  await walk(source);
  const installed = JSON.parse(await readFile(join(root, "config/xetex/installed-state.json"), "utf8"));
  const options = JSON.parse(await readFile(join(root, "config/xetex/map-options.json"), "utf8"));
  assert.equal(options.path, "fonts/map/pdftex/updmap/pdftex.map");
  assert.equal(options.transform, "trim-font-map-v1");
  assert.equal(installed[options.path].transform, options.transform);
  assert.equal(installed[options.path].sha256, options.sourceSha256);
  for (const [path, entry] of Object.entries(installed)) {
    safe(path);
    assert.ok(!path.startsWith("/") && path.split("/").every(p => p && p !== "." && p !== ".."), "unsafe installed path");
    const digest = await fileSha256(resolve(texliveRoot, "texmf-var", path));
    assert.equal(digest, entry.sha256, "installed-state checksum mismatch: " + path);
    rows.set(path, digest);
    files++;
  }
  const digest = hash([...rows].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([path, sha]) => path + "\t" + sha + "\n").join(""));
  const metadata = JSON.parse(await readFile(join(root, "build/xetex/texmf-view.json"), "utf8"));
  assert.deepEqual(metadata, { files, excludedFonts: excludedFonts.sort() }, "view metadata differs from installed selection");
  assert.equal(await fileSha256(join(root, "build/xetex/map-sources/pdftex.map")), options.sourceSha256);
  return digest;
}

export async function deriveInputKey(root, texliveRoot) {
  const parts = {
    tracked: trackedDigest(root, ["config/xetex/", "tests/xetex/", "tests/corpus/", "tests/spike-corpus/",
      "scripts/", "closure/", "toolchain.lock.json"], DERIVE_OUTPUTS.slice(0, 2)),
    files: {}, directories: {},
  };
  for (const path of ["build/xetex/xetex.js", "build/xetex/xetex.wasm", "build/xetex/xelatex.fmt",
    "build/xetex/map-sources/pdftex.map", "build/cjk/fonts-zh-hans.tar.gz", "build/cjk/fonts-zh-hant.tar.gz",
    "build/cjk/fonts-ja.tar.gz", "build/cjk/fonts-ko.tar.gz", "src/engine-v2/texfiles.tar.gz", "src/engine-v2/pdftocairo.js"])
    parts.files[path] = await fileSha256(join(root, path));
  parts.files["texlive.tlpdb"] = await fileSha256(join(texliveRoot, "tlpkg/texlive.tlpdb"));
  parts.directories["build/xetex/fonts"] = await treeDigest(join(root, "build/xetex/fonts"));
  return { key: hash(JSON.stringify(parts)), parts };
}

export function reuseDecision(record, current) {
  const derive = reason => ({ action: "derive", reason });
  if (!record) return derive("missing record");
  if (!object(record) || record.schemaVersion !== 1 || !object(record.parts)
    || !validHash(record.inputKey) || !validHash(record.viewBefore) || !validHash(record.viewAfter)
    || !object(record.outputs) || !object(current?.outputs)
    || Object.keys(record.outputs).length !== DERIVE_OUTPUTS.length
    || Object.keys(current.outputs).length !== DERIVE_OUTPUTS.length
    || DERIVE_OUTPUTS.some(path => !validHash(record.outputs[path]) || !validHash(current.outputs[path])))
    return derive("invalid record or output inventory");
  if (record.inputKey !== current.key) return derive("input key changed");
  if (DERIVE_OUTPUTS.some(path => record.outputs[path] !== current.outputs[path])) return derive("output hashes changed");
  if (current.view === record.viewAfter) return { action: "reuse", reason: "derived view matches" };
  if (current.view === record.viewBefore) return { action: "transform", reason: "initial view matches" };
  return derive("view is unknown");
}
