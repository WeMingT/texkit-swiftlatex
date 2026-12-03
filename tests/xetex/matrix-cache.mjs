import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, readFile, readdir, rename, rm, utimes, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileSha256, treeDigest, viewDigest } from "./input-digest.mjs";
import { PRODUCER_FILES, readRawOutput } from "./matrix-produce.mjs";
import { PYTHON } from "./python.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const validHash = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const members = ["main.tex", "input-key.json", "raw-result.json", "main.log", "xdvipdfmx.stderr",
  "main.pdf", "main.svg", "inspection.json"];

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
export const cacheKey = parts => hash(JSON.stringify(canonical(parts)));

export async function keyParts({ root, engineKind, reset, c, source, runInputs }) {
  const producer = {};
  for (const path of PRODUCER_FILES) producer[path] = await fileSha256(join(root, path));
  return { schemaVersion: 1, engineKind, reset, producerSha: cacheKey(producer),
    case: { id: c.id, documentSha256: hash(Buffer.from(source, "utf8")),
      languages: c.languages, main: c.main, env: c.env ?? {} }, runInputs };
}

export async function collectRunInputs({ root, engineKind, engineDirectory, scheduling }) {
  assert.ok(["session", "worker"].includes(engineKind), "unknown runtime input mode");
  const image = process.env.TEXKIT_BUILDER_IMAGE_ID;
  assert.ok(typeof image === "string" && /^sha256:[0-9a-f]{64}$/.test(image), "verified toolchain image identity is required");
  assert.equal(process.env.TEXKIT_BUILDER_IMAGE_KIND, "builder", "matrix requires the builder toolchain");
  assert.ok(typeof scheduling === "string" && scheduling.length, "missing production scheduling identity");
  const files = {}, trees = {};
  const common = ["src/engine-v2/pdftocairo.js", "scripts/in-builder.sh", "scripts/build-resources.py",
    "tests/xetex/matrix-cache.mjs", "tests/xetex/input-digest.mjs", "tests/xetex/test_core_inputs.py"];
  for (const path of common) files[path] = await fileSha256(join(root, path));
  if (engineKind === "session") {
    for (const name of ["xetex.js", "xetex.wasm", "xelatex.fmt"])
      files["engine/" + name] = await fileSha256(join(engineDirectory, name));
    for (const path of ["build/xetex/map-sources/pdftex.map", "config/xetex/texmf.cnf", "config/xetex/fonts.conf"])
      files[path] = await fileSha256(join(root, path));
    trees.view = await viewDigest(root);
    trees.fonts = await treeDigest(join(root, "build/xetex/fonts"));
  } else {
    for (const name of ["xetex.worker.js", "xetex.wasm", "xelatex.fmt.gz", "texfiles-xetex.tar.gz",
      "fonts-zh-hans.tar.gz", "fonts-zh-hant.tar.gz", "fonts-ja.tar.gz", "fonts-ko.tar.gz"])
      files["build/cjk/" + name] = await fileSha256(join(root, "build/cjk", name));
    files["src/engine-v2/texfiles.tar.gz"] = await fileSha256(join(root, "src/engine-v2/texfiles.tar.gz"));
  }
  return { files, trees, scheduling: hash(scheduling), toolchain: { image, node: process.version,
    python: execFileSync(PYTHON, ["--version"], { encoding: "utf8" }).trim(),
    platform: process.platform, arch: process.arch, execArgv: process.execArgv,
    nodeOptions: process.env.NODE_OPTIONS ?? "",
    environment: Object.fromEntries(["SOURCE_DATE_EPOCH", "FORCE_SOURCE_DATE", "TEXLIVE_ROOT", "TEXKIT_PYTHON",
      "LANG", "LC_ALL", "TZ"].map(name => [name, process.env[name] ?? null])) } };
}

async function regularBytes(path) {
  assert.ok((await lstat(path)).isFile(), "cache member must be a regular file");
  return readFile(path);
}
async function inventory(directory) {
  const files = {};
  for (const name of members) {
    try {
      const bytes = await regularBytes(join(directory, name));
      files[name] = { bytes: bytes.length, sha256: hash(bytes) };
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return files;
}

export async function openCache(dir, { maxBytes = 2147483648 } = {}) {
  assert.ok(Number.isSafeInteger(maxBytes) && maxBytes >= 0, "invalid cache byte limit");
  dir = resolve(dir);
  await mkdir(dir, { recursive: true });
  assert.ok((await lstat(dir)).isDirectory(), "cache root must be a directory");
  const pathFor = key => {
    assert.ok(validHash(key), "invalid cache key");
    return join(dir, key.slice(0, 2), key);
  };
  async function inspect(key) {
    const directory = pathFor(key);
    assert.ok((await lstat(join(dir, key.slice(0, 2)))).isDirectory(), "cache prefix must be a directory");
    const info = await lstat(directory);
    assert.ok(info.isDirectory(), "cache entry must be a directory");
    const entryBytes = await regularBytes(join(directory, "entry.json"));
    const entry = JSON.parse(entryBytes);
    assert.equal(entry.schemaVersion, 1, "invalid cache schema");
    assert.equal(entry.key, key, "cache key differs");
    assert.ok(entry.files && typeof entry.files === "object" && !Array.isArray(entry.files), "missing cache inventory");
    assert.deepEqual((await readdir(directory)).sort(), [...Object.keys(entry.files), "entry.json"].sort(), "cache file inventory differs");
    assert.ok(Object.keys(entry.files).every(name => members.includes(name)), "unexpected cache member");
    for (const name of ["main.tex", "input-key.json", "raw-result.json", "main.log", "xdvipdfmx.stderr"])
      assert.ok(entry.files[name], "incomplete cache entry");
    assert.deepEqual(await inventory(directory), entry.files, "cache member checksum differs");
    const input = JSON.parse(await regularBytes(join(directory, "input-key.json")));
    assert.equal(input.schemaVersion, 1, "invalid cached input schema");
    assert.equal(input.key, key, "cached production key differs");
    const raw = await readRawOutput(directory);
    assert.deepEqual(await inventory(directory), entry.files, "cache changed during reading");
    return { raw, bytes: entryBytes.length + Object.values(entry.files).reduce((sum, file) => sum + file.bytes, 0),
      mtime: info.mtimeMs, directory };
  }
  async function valid(key) {
    try { return await inspect(key); }
    catch (error) {
      if (error.code === "EACCES" || error.code === "EPERM" || error.code === "EIO") throw error;
      return null;
    }
  }
  return {
    async get(key) {
      const entry = await valid(key);
      if (!entry) return null;
      const now = new Date();
      await utimes(entry.directory, now, now);
      return entry.raw;
    },
    async put(key, rawDir) {
      const destination = pathFor(key), parent = join(dir, key.slice(0, 2));
      await mkdir(parent, { recursive: true });
      assert.ok((await lstat(parent)).isDirectory(), "cache prefix must be a directory");
      if (await valid(key)) return;
      const temporary = join(parent, ".tmp-" + randomUUID());
      await mkdir(temporary);
      try {
        await readRawOutput(rawDir);
        const input = JSON.parse(await regularBytes(join(rawDir, "input-key.json")));
        assert.equal(input.schemaVersion, 1, "invalid input key schema");
        assert.equal(input.key, key, "raw production key differs");
        const files = await inventory(rawDir);
        assert.ok(files["main.tex"], "missing raw source");
        for (const name of Object.keys(files)) await writeFile(join(temporary, name), await regularBytes(join(rawDir, name)));
        assert.deepEqual(await inventory(temporary), files, "raw members changed during cache publication");
        await readRawOutput(temporary);
        await writeFile(join(temporary, "entry.json"), JSON.stringify({ schemaVersion: 1, key, files }, null, 2) + "\n", { flag: "wx" });
        for (;;) {
          try { await rename(temporary, destination); break; }
          catch (error) {
            if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
            if (await valid(key)) break;
            const stale = join(parent, ".tmp-invalid-" + randomUUID());
            try { await rename(destination, stale); }
            catch (error) { if (error.code !== "ENOENT") throw error; }
            await rm(stale, { recursive: true, force: true });
          }
        }
      } finally { await rm(temporary, { recursive: true, force: true }); }
    },
    async evict() {
      const entries = [];
      for (const prefix of await readdir(dir, { withFileTypes: true })) {
        if (!/^[0-9a-f]{2}$/.test(prefix.name) || !prefix.isDirectory()) continue;
        const parent = join(dir, prefix.name);
        for (const item of await readdir(parent, { withFileTypes: true })) {
          const key = item.name;
          if (key.startsWith(".tmp-")) { await rm(join(parent, key), { recursive: true, force: true }); continue; }
          if (!validHash(key) || !key.startsWith(prefix.name)) continue;
          const entry = await valid(key);
          if (entry) entries.push(entry);
          else await rm(join(parent, key), { recursive: true, force: true });
        }
      }
      let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
      entries.sort((a, b) => a.mtime - b.mtime || a.directory.localeCompare(b.directory));
      for (const entry of entries) {
        if (total <= maxBytes) break;
        await rm(entry.directory, { recursive: true, force: true });
        total -= entry.bytes;
      }
    },
  };
}
