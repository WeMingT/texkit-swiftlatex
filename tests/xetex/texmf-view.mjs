import assert from "node:assert/strict";
import { readFile, mkdir, rm, copyFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const latinOtf = (path) => /^fonts\/opentype\/public\/lm\/[^/]+\.otf$/.test(path)
  || path === "fonts/opentype/public/lm-math/latinmodern-math.otf";

function cjkType1Files(tlpdb) {
  const collections = new Set(["collection-langcjk", "collection-langchinese",
    "collection-langjapanese", "collection-langkorean"]);
  const packages = new Map();
  for (const block of tlpdb.split(/\n\s*\n/)) {
    const name = block.match(/^name (\S+)/m)?.[1];
    if (!name) continue;
    packages.set(name, {
      dependencies: [...block.matchAll(/^depend (\S+)/gm)].map((m) => m[1]),
      files: [...block.matchAll(/^\s+(?:RELOC\/)?texmf-dist\/(fonts\/type1\/\S+)/gm)].map((m) => m[1]),
    });
  }
  const seen = new Set();
  const files = new Set();
  const visit = (name) => {
    // Shared base collections are not CJK font packages.
    if (name.startsWith("collection-") && !collections.has(name)) return;
    if (seen.has(name)) return;
    seen.add(name);
    const pkg = packages.get(name);
    if (!pkg) return;
    for (const file of pkg.files) files.add(file);
    // A package's runtime dependencies do not belong to its collection.
    if (collections.has(name)) {
      for (const dependency of pkg.dependencies) visit(dependency);
    }
  };
  for (const name of collections) {
    assert.ok(packages.has(name), `missing collection: ${name}`);
    visit(name);
  }
  return files;
}

export async function buildTexmfView({ src, out }) {
  src = await realpath(src);
  out = resolve(out);
  assert.ok(out.startsWith(resolve(root, "build/xetex") + sep), "output must be under the build directory");
  assert.ok(!out.startsWith(src + sep) && !src.startsWith(out + sep));
  const texlive = dirname(src);
  const installed = JSON.parse(await readFile(resolve(root, "config/xetex/installed-state.json"), "utf8"));
  const mapOptions = JSON.parse(await readFile(resolve(root, "config/xetex/map-options.json"), "utf8"));
  assert.equal(mapOptions.path, "fonts/map/pdftex/updmap/pdftex.map");
  assert.equal(mapOptions.transform, "trim-font-map-v1");
  assert.equal(installed[mapOptions.path].transform, mapOptions.transform);
  assert.equal(installed[mapOptions.path].sha256, mapOptions.sourceSha256);
  for (const [path, entry] of Object.entries(installed)) {
    const bytes = await readFile(resolve(texlive, "texmf-var", path));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.sha256,
      `installed-state checksum mismatch: ${path}`);
  }
  const excludedType1 = cjkType1Files(await readFile(resolve(texlive, "tlpkg/texlive.tlpdb"), "utf8"));
  const excludedFonts = [];
  let files = 0;
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const walk = async (directory, prefix = "") => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = prefix + entry.name;
      const from = resolve(directory, entry.name);
      const to = resolve(out, path);
      if (entry.isDirectory()) {
        await mkdir(to, { recursive: true });
        await walk(from, path + "/");
        continue;
      }
      if (path === "ls-R") continue;
      if ((path.startsWith("fonts/opentype/") && !latinOtf(path))
        || path.startsWith("fonts/truetype/") || excludedType1.has(path)
        || (/\.(otf|ttf|ttc)$/i.test(path) && !latinOtf(path))) {
        excludedFonts.push(path);
        continue;
      }
      assert.ok(!/\.(ttf|ttc)$/i.test(path), `unexpected TrueType file: ${path}`);
      assert.ok(!/\.otf$/i.test(path) || latinOtf(path), `unexpected OpenType file: ${path}`);
      const fontFile = path.startsWith("fonts/") && /\.(otf|ttf|ttc|pfb|pfa|t42|tfm|ofm|vf)$/i.test(path);
      assert.ok(!(fontFile && /fandol/i.test(path)), `unexpected font: ${path}`);
      const actual = entry.isSymbolicLink() ? await realpath(from) : from;
      assert.ok(actual.startsWith(src + sep), `file outside source tree: ${path}`);
      assert.ok((await stat(actual)).isFile(), `not a regular file: ${path}`);
      await copyFile(actual, to);
      files++;
    }
  };
  await walk(src);
  // updmap writes these into texmf-var; retain the installed map bytes.
  for (const [path, entry] of Object.entries(installed)) {
    const from = resolve(texlive, "texmf-var", path);
    const to = resolve(out, path);
    assert.ok((await stat(from)).isFile(), `missing generated map: ${path}`);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
    assert.equal(createHash("sha256").update(await readFile(to)).digest("hex"), entry.sha256,
      `copied installed-state checksum mismatch: ${path}`);
    files++;
    if (path === mapOptions.path) {
      const frozen = resolve(root, "build/xetex/map-sources/pdftex.map");
      await mkdir(dirname(frozen), { recursive: true });
      await copyFile(from, frozen);
    }
  }
  execFileSync(resolve(texlive, "bin/x86_64-linux/mktexlsr"), [out], { encoding: "utf8" });
  assert.ok((await stat(resolve(out, "ls-R"))).size > 0);
  assert.ok((await stat(resolve(out, "tex/latex/ctex/fontset/ctex-fontset-fandol.def"))).isFile());
  return { files, excludedFonts: excludedFonts.sort() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let allPass = false;
  try {
    const texlive = process.env.TEXLIVE_ROOT ?? resolve(process.env.HOME, "texlive/2025");
    const report = await buildTexmfView({ src: resolve(texlive, "texmf-dist"), out: resolve(root, "build/xetex/texmf-view") });
    await writeFile(resolve(root, "build/xetex/texmf-view.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(`PASS: ${report.files} files; ${report.excludedFonts.length} excluded font files`);
    allPass = true;
  } catch (error) {
    console.error(error);
  }
  process.exit(allPass ? 0 : 1);
}
