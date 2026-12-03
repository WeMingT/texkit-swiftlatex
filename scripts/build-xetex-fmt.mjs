import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runApplet } from "../tests/xetex/runtime.mjs";
import { checkXetexFormat } from "./check-fmt-preload.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function preloadTeX() {
  const packages = [], libraries = [];
  const source = await readFile(resolve(root, "closure/fmt-preload.txt"), "utf8");
  for (const raw of source.split("\n")) {
    const entry = raw.split("#")[0].trim();
    if (!entry) continue;
    const colon = entry.indexOf(":");
    assert.ok(colon !== -1, `fmt-preload.txt: malformed entry ${raw}`);
    const kind = entry.slice(0, colon), name = entry.slice(colon + 1).trim();
    if (kind === "pkg") packages.push(name);
    else if (kind === "lib") libraries.push(name);
    else throw new Error(`fmt-preload.txt: unknown entry kind ${raw}`);
  }
  assert.ok(!packages.some(name => /^(?:xecjk|fontspec)$/i.test(name)),
    "font packages must load at runtime");
  assert.ok(!libraries.length || packages.includes("tikz"),
    "fmt-preload.txt: lib: entries need pkg:tikz");
  const lines = packages.map(name => `\\RequirePackage{${name}}`);
  if (libraries.length) lines.push(`\\usetikzlibrary{${libraries.join(",")}}`);
  return lines.join("\n");
}

async function buildOnce(engine, output, index, metadata, source, kernel) {
  const start = performance.now();
  const result = await runApplet(engine,
    ["xetex", "-ini", "-jobname=xelatex", "-progname=xelatex", "-etex", "-recorder", "xelatex.ini"],
    { texmf: { kind: "nodefs", root: resolve(root, "build/xetex/texmf-view") } });
  const log = result.fs.analyzePath("/work/xelatex.log").exists
    ? result.fs.readFile("/work/xelatex.log", { encoding: "utf8" }) : result.stdout;
  await writeFile(resolve(output, `xelatex-fmt-${index}.log`), log + "\n" + result.stderr);
  assert.equal(result.rc, 0, log + result.stderr);
  assert.ok(log.includes("LaTeX2e <2025-11-01>"), "unexpected LaTeX source revision");
  assert.ok(!/^!/m.test(log), log);
  const fmt = Buffer.from(result.fs.readFile("/work/xelatex.fmt"));
  assert.ok(fmt.length > 0);
  const fls = result.fs.readFile("/work/xelatex.fls", { encoding: "utf8" });
  await writeFile(resolve(output, `xelatex-fmt-${index}.fls`), fls);
  const record = { ...metadata, fmtBytes: fmt.length, sha256: hash(fmt),
    filesServedList: [...new Set(fls.split("\n").filter(line => line.startsWith("INPUT ")).map(line => line.slice(6)))].sort() };
  if (metadata.mode === "font-redirect-only") checkXetexFormat(record, source, kernel);
  await writeFile(resolve(output, `xelatex-fmt-${index}.meta.json`), JSON.stringify(record, null, 2) + "\n");
  console.log(`PASS format run ${index}: ${fmt.length} bytes; sha256=${hash(fmt)}; ms=${(performance.now() - start).toFixed(3)}`);
  return fmt;
}

let allPass = false;
let originalSource;
try {
  let engineDirectory = resolve(root, "build/xetex"), output = engineDirectory;
  let preload = false, fontRedirectOnly = false;
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    if (option === "--preload") { preload = true; continue; }
    if (option === "--font-redirect-only") {
      assert.equal(fontRedirectOnly, false, "font redirect mode must be specified once");
      fontRedirectOnly = true; continue;
    }
    assert.ok(["--xetex-dir", "--out"].includes(option), `unknown option: ${option}`);
    const value = args[++index];
    assert.ok(value && !value.startsWith("--"), `missing value: ${option}`);
    if (option === "--xetex-dir") engineDirectory = resolve(root, value);
    else output = resolve(root, value);
  }
  assert.ok(!(preload && fontRedirectOnly), "font redirect mode cannot preload packages or libraries");
  const [wasm, texmfConfig, fontConfig] = await Promise.all([
    readFile(resolve(engineDirectory, "xetex.wasm")),
    readFile(resolve(root, "config/xetex/texmf.cnf")),
    readFile(resolve(root, "config/xetex/fonts.conf")),
  ]);
  const engine = { module: await WebAssembly.compile(wasm),
    factory: require(resolve(engineDirectory, "xetex.js")), texmfConfig, fontConfig };
  await mkdir(output, { recursive: true });
  let source, kernel;
  const metadata = { mode: fontRedirectOnly ? "font-redirect-only" : preload ? "preload" : "plain",
    preloads: [], inlined: [] };
  if (preload || fontRedirectOnly) {
    const path = resolve(root, "build/xetex/texmf-view/tex/latex/base/latex.ltx");
    const bytes = await readFile(path);
    kernel = bytes;
    const at = bytes.lastIndexOf("\\dump");
    assert.ok(at !== -1, "latex.ltx carries no \\dump: preload injection point missing");
    const block = fontRedirectOnly ? await readFile(resolve(root, "closure/fmt-font-redirect.tex"))
      : Buffer.from(await preloadTeX());
    source = Buffer.concat([bytes.subarray(0, at), block, Buffer.from("\n"), bytes.subarray(at)]);
    Object.assign(metadata, { kernelSha256: hash(bytes), sourceSha256: hash(source),
      inlined: fontRedirectOnly ? [{ path: "closure/fmt-font-redirect.tex", bytes: block.length, sha256: hash(block) }] : [] });
    if (fontRedirectOnly) checkXetexFormat({ ...metadata, filesServedList: ["latex.ltx"] }, source, kernel);
    originalSource = { path, bytes };
    await writeFile(path, source);
    await writeFile(resolve(output, "xelatex-fmt-source.ltx"), source);
  }
  const first = await buildOnce(engine, output, 1, metadata, source, kernel);
  const second = await buildOnce(engine, output, 2, metadata, source, kernel);
  assert.equal(hash(first), hash(second), "format builds differ");
  assert.ok(first.equals(second), "format bytes differ");
  await writeFile(resolve(output, "xelatex.fmt"), first);
  const firstGzip = gzipSync(first, { level: 9, mtime: 0 }), secondGzip = gzipSync(second, { level: 9, mtime: 0 });
  assert.ok(firstGzip.equals(secondGzip), "format gzip bytes differ");
  await writeFile(resolve(output, "xelatex.fmt.gz"), firstGzip);
  console.log(`PASS xelatex.fmt double build: sha256=${hash(first)}`);
  allPass = true;
} catch (error) {
  console.error(error);
} finally {
  if (originalSource) {
    try {
      await writeFile(originalSource.path, originalSource.bytes);
      assert.equal(hash(await readFile(originalSource.path)), hash(originalSource.bytes),
        "format build changed the source view");
    } catch (error) {
      console.error(error);
      allPass = false;
    }
  }
}
process.exit(allPass ? 0 : 1);
