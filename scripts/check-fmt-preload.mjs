// Check declared preloads against the complete format supply and closure.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");

export function checkXetexFormat(meta, source, kernel) {
  const redirect = readFileSync(new URL("../closure/fmt-font-redirect.tex", import.meta.url));
  const record = { path: "closure/fmt-font-redirect.tex", bytes: redirect.length, sha256: digest(redirect) };
  assert.equal(meta.mode, "font-redirect-only", "XeTeX format must use font-redirect-only mode");
  assert.deepEqual(meta.preloads, [], "XeTeX format contains package or library preloads");
  assert.deepEqual(meta.inlined, [record], "XeTeX font redirect must be inlined exactly once");
  assert.equal(meta.kernelSha256, digest(kernel), "XeTeX kernel source checksum mismatch");
  assert.equal(meta.sourceSha256, digest(source), "XeTeX injected source checksum mismatch");
  const at = kernel.lastIndexOf("\\dump");
  assert.ok(at >= 0, "XeTeX kernel has no dump point");
  const expected = Buffer.concat([kernel.subarray(0, at), redirect, Buffer.from("\n"), kernel.subarray(at)]);
  assert.ok(source.equals(expected), "XeTeX source contains a missing, repeated or additional preload");
  assert.ok(Array.isArray(meta.filesServedList) && meta.filesServedList.every(name => typeof name === "string"),
    "XeTeX format file supply must be recorded");
  assert.ok(meta.filesServedList.some(name => path.basename(name) === "latex.ltx"), "XeTeX kernel was not supplied");
  // The unmodified kernel probes these compatibility files during format init.
  // They also occur in the byte-identical plain-format control, without package loading.
  const kernelProbes = new Set([
    "/texlive/texmf-dist/tex/generic/atbegshi/atbegshi.sty",
    "/texlive/texmf-dist/tex/latex/atveryend/atveryend.sty",
    "/texlive/texmf-dist/tex/latex/base/atbegshi-ltx.sty",
    "/texlive/texmf-dist/tex/latex/base/atveryend-ltx.sty",
  ]);
  assert.ok(meta.filesServedList.every(name => !/\.sty$|tikzlibrary|fmt-pgfplots-hint\.tex$/i.test(name)
    || kernelProbes.has(name)),
    "XeTeX format supplied a package or library preload");
  return { mode: meta.mode, preloads: [], inlined: [record], filesServed: meta.filesServedList.length, checked: true };
}

function main() {
  if (process.argv[2] === "--xetex") {
    if (process.argv.length !== 5 || !process.env.TEXLIVE_ROOT)
      throw new Error("usage: check-fmt-preload.mjs --xetex <meta.json> <injected-source.ltx> (requires TEXLIVE_ROOT)");
    const meta = JSON.parse(readFileSync(process.argv[3], "utf8"));
    const source = readFileSync(process.argv[4]);
    const kernel = readFileSync(path.join(process.env.TEXLIVE_ROOT, "texmf-dist/tex/latex/base/latex.ltx"));
    const result = checkXetexFormat(meta, source, kernel);
    const fmt = readFileSync(path.join(path.dirname(process.argv[3]), "xelatex.fmt"));
    assert.equal(meta.fmtBytes, fmt.length, "XeTeX format byte count differs from metadata");
    assert.equal(meta.sha256, digest(fmt), "XeTeX format checksum differs from metadata");
    console.log(JSON.stringify(result));
    return;
  }
  if (process.argv.length !== 4) throw new Error("usage: check-fmt-preload.mjs <meta.json> <closure-list>");
  const meta = JSON.parse(readFileSync(process.argv[2], "utf8"));
  if (!Array.isArray(meta.filesServedList) || meta.filesServedList.some((name) => typeof name !== "string"))
    throw new Error("filesServedList must contain file names");
  const served = new Set(meta.filesServedList);
  const closure = new Set(readFileSync(process.argv[3], "utf8").split("\n").map((line) => line.trim()).filter(Boolean));
  const declared = [];
  const inlined = [];
  const entries = [];
  const root = fileURLToPath(new URL("../", import.meta.url));
  const preloadPath = fileURLToPath(new URL("../closure/fmt-preload.txt", import.meta.url));
  for (const raw of readFileSync(preloadPath, "utf8").split("\n")) {
    const entry = raw.split("#")[0].trim();
    if (!entry) continue;
    const [kind, name, extra] = entry.split(":");
    if (!name || extra !== undefined || !["pkg", "lib", "inline"].includes(kind)) throw new Error(`invalid preload: ${entry}`);
    entries.push(entry);
    if (kind === "inline") {
      if (path.isAbsolute(name) || name.split("/").includes("..")) throw new Error(`invalid inline path: ${name}`);
      const bytes = readFileSync(path.join(root, name));
      const record = { path: name, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
      const matches = (meta.inlined || []).filter((item) => item.path === name);
      if (matches.length !== 1 || matches[0].bytes !== record.bytes || matches[0].sha256 !== record.sha256)
        throw new Error(`inline metadata differs from source: ${name}`);
      if (closure.has(name) || closure.has(path.basename(name))) throw new Error(`inline file is a closure member: ${name}`);
      inlined.push(record);
      continue;
    }
    const filename = kind === "pkg" ? `${name}.sty` : `tikzlibrary${name}.code.tex`;
    if (!served.has(filename)) throw new Error(`declared preload was not supplied: ${filename}`);
    if (!closure.has(filename)) throw new Error(`declared preload is outside the closure: ${filename}`);
    declared.push(filename);
  }
  if (inlined.filter((item) => item.path === "closure/fmt-font-redirect.tex").length !== 1)
    throw new Error("missing inline:closure/fmt-font-redirect.tex preload");
  if (!Array.isArray(meta.inlined) || meta.inlined.length !== inlined.length)
    throw new Error("inline metadata has undeclared files");
  if (entries[0] !== "inline:closure/fmt-font-redirect.tex")
    throw new Error("font redirect must be the first preload");
  if (entries.indexOf("inline:closure/fmt-pgfplots-hint.tex") !== entries.indexOf("pkg:pgfplots") + 1)
    throw new Error("compatibility hint setting must follow pgfplots");
  if (JSON.stringify(meta.inlined) !== JSON.stringify(inlined))
    throw new Error("inline metadata order differs from preload order");
  console.log(JSON.stringify({ declared, inlined, filesServed: meta.filesServedList.length, checked: true }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(); } catch (error) { console.error(String(error)); process.exitCode = 1; }
}
