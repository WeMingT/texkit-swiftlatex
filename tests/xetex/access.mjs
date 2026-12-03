import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { dirname, resolve, basename, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { mapCoreFile } from "../../scripts/derive-xetex-closure.mjs";
import { CASES } from "./cases.mjs";
import { assembleXetexDocument } from "./header.mjs";
import { loadEngine, createSession, loadFontPack, runApplet, SOURCE_DATE_EPOCH } from "./runtime.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const view = resolve(root, "build/xetex/texmf-view");
const prefix = "/texlive/texmf-dist/";
// Source checksums and generated output checksums have separate declarations.
const installedState = JSON.parse(await readFile(resolve(root, "config/xetex/installed-state.json"), "utf8"));
export const CORE_OVERRIDES = Object.entries(installedState)
  .filter(([, entry]) => entry.overridesCore !== undefined).map(([path]) => path);

export async function probeClosure(results) {
  execFileSync(process.env.TEXKIT_PYTHON ?? "python3",
    [resolve(root, "tests/xetex/test_core_inputs.py"), "--verify-generated-map"]);
  const files = [...new Set(results.flatMap((r) => Object.values(r.opened).flat())
    .filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length)))].sort();
  const texlive = process.env.TEXLIVE_ROOT ?? resolve(process.env.HOME, "texlive/2025");
  const entries = JSON.parse(execFileSync(process.env.TEXKIT_PYTHON ?? "python3",
    [resolve(root, "tests/xetex/test_core_inputs.py"), "--core-members"],
    { encoding: "utf8", maxBuffer: 64 * 2 ** 20 }));
  const names = entries.map(entry => entry.name);
  const paths = execFileSync(resolve(texlive, "bin/x86_64-linux/kpsewhich"),
    ["--progname=pdflatex", ...names], { encoding: "utf8", maxBuffer: 2 ** 20 }).trim().split("\n");
  assert.equal(paths.length, names.length, "core file resolution must be complete");
  const core = new Map(paths.map((p, i) => {
    const tree = p.includes("/texmf-var/") ? "texmf-var" : "texmf-dist";
    assert.ok(p.startsWith(resolve(texlive, tree) + "/"), "core resolution outside frozen tree");
    return [relative(resolve(texlive, tree), p), entries[i]];
  }));
  assert.equal(core.size, entries.length, "duplicate core paths");
  let allBytes = 0, incrementalBytes = 0;
  const incremental = [], shared = [], differences = [];
  for (const p of files) {
    const bytes = await readFile(resolve(view, p));
    allBytes += bytes.length;
    if (core.has(p)) {
      const entry = core.get(p);
      const mapped = mapCoreFile({ name: entry.name, path: p, bytes,
        coreBytes: Buffer.from(entry.bytes, "base64"), installed: installedState });
      if (mapped !== "-") { shared.push(p); continue; }
      differences.push(p);
    }
    incremental.push(p);
    incrementalBytes += bytes.length;
  }
  return { all: { files, bytes: allBytes }, incremental: { files: incremental, bytes: incrementalBytes },
    shared, differences };
}

export async function closureSizes(closure) {
  const out = resolve(root, "build/xetex/probe-closure");
  await mkdir(out, { recursive: true });
  await writeFile(resolve(out, "files.txt"), closure.incremental.files.join("\n") + "\n");
  const tar = execFileSync("tar", ["--sort=name", `--mtime=@${SOURCE_DATE_EPOCH}`, "--owner=0",
    "--group=0", "--numeric-owner", "-cf", "-", "-C", view, "-T", resolve(out, "files.txt")],
  { maxBuffer: 64 * 2 ** 20 });
  const compressed = gzipSync(tar, { level: 9 });
  await writeFile(resolve(out, "incremental.tar.gz"), compressed);
  const sizes = {};
  for (const name of ["xetex.js", "xetex.wasm", "xelatex.fmt"]) {
    const bytes = await readFile(resolve(root, "build/xetex", name));
    sizes[name] = { raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length };
  }
  sizes.incremental = { raw: closure.incremental.bytes, tar: tar.length, gzip: compressed.length };
  sizes.total = Object.values(sizes).reduce((sum, s) => sum + s.gzip, 0);
  assert.ok(sizes.total <= 20 * 2 ** 20, `base assets exceed budget: ${sizes.total}`);
  await writeFile(resolve(out, "closure.json"), JSON.stringify(closure, null, 2) + "\n");
  await writeFile(resolve(out, "sizes.json"), JSON.stringify(sizes, null, 2) + "\n");
  return sizes;
}

async function main() {
  const engine = await loadEngine();
  const fmt = await readFile(resolve(root, "build/xetex/xelatex.fmt"));
  const pack = await loadFontPack("zh-Hans");
  const session = createSession(engine, { reset: "B", fmt, texmf: { kind: "nodefs", root: view } });
  session.addFontPack("zh-Hans", pack);
  const results = [];
  const font = "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf";
  try {
    for (const id of ["base-zh", "ctex-default-fontset"]) {
      const c = CASES.find((c) => c.id === id);
      assert.ok(c, `missing case: ${id}`);
      const result = await session.compile({ source: assembleXetexDocument(c), main: c.main,
        languages: c.languages, record: true });
      await mkdir(resolve(root, "build/xetex/access-out"), { recursive: true });
      await writeFile(resolve(root, "build/xetex/access-out", id + ".json"), JSON.stringify({
        ...result, pdf: result.pdf?.length, xdv: result.xdv?.length,
      }, null, 2) + "\n");
      assert.equal(result.status, "ok", result.log + result.dvipdfmxStderr);
      for (const applet of ["xetex", "xdvipdfmx"]) {
        assert.ok(result.opened[applet].includes(font), `${applet} did not record the FreeType font`);
        assert.ok(!result.opened[applet].some((p) => p.startsWith(prefix + "fonts/")
          && /fandol/i.test(p) && /\.(otf|ttf|ttc|pfb|pfa|tfm|ofm|vf)$/i.test(p)));
      }
      assert.ok(result.opened.xdvipdfmx.some((p) => /\.(map|enc|cmap)$/i.test(p)));
      if (id.startsWith("ctex")) {
        assert.ok(result.opened.xetex.some((p) => p.endsWith("ctex-fontset-fandol.def")));
        assert.ok(result.fallbackLines.some((p) => /"\[?Fandol/.test(p)));
        assert.ok(result.fallbackLines.every((p) => p.endsWith('"' + font + '"')
          || p.endsWith('"/texkit-fonts/zh-Hans/NotoSansCJKsc-Bold.otf"')));
      } else {
        const files = { "/texkit/xelatex.fmt": fmt, "main.tex": new TextEncoder().encode(assembleXetexDocument(c)) };
        for (const [name, bytes] of pack) files["/texkit-fonts/zh-Hans/" + name] = bytes;
        const recorded = await runApplet(engine, ["xelatex", "--fmt=/texkit/xelatex.fmt", "--progname=xelatex",
          "--no-pdf", "--interaction=nonstopmode", "--halt-on-error", "--no-shell-escape", "--recorder", "main.tex"],
        { texmf: { kind: "nodefs", root: view }, files });
        assert.equal(recorded.rc, 0);
        const flsName = recorded.fs.readdir("/work").find((p) => p.endsWith(".fls"));
        assert.ok(flsName);
        const fls = recorded.fs.readFile("/work/" + flsName, { encoding: "utf8" });
        assert.ok(!fls.includes(font), "recorder unexpectedly contains the directly opened font");
        await mkdir(resolve(root, "build/xetex/access-out"), { recursive: true });
        await writeFile(resolve(root, "build/xetex/access-out/base-zh.fls"), fls);
      }
      results.push(result);
      console.log(`PASS ${id} file access`);
    }
  } finally { session.close(); }
  const closure = await probeClosure(results);
  const sizes = await closureSizes(closure);
  await writeFile(resolve(root, "build/xetex/access-out/summary.json"), JSON.stringify({
    results: results.map((r) => ({ ...r, pdf: r.pdf?.length, xdv: r.xdv?.length })), closure, sizes,
  }, null, 2) + "\n");
  console.log(`PASS closure: ${closure.all.files.length} files; base bytes ${sizes.total}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await main(); process.exit(0); } catch (error) { console.error(error); process.exit(1); }
}
