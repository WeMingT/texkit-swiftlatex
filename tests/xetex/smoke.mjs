import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEngine, createSession } from "./runtime.mjs";
import { pdfToSvg } from "./svg.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const latin = String.raw`\documentclass{standalone}\usepackage{tikz}\begin{document}\tikz\node[draw]{Hello};\end{document}`;
let allPass = false;
let session;
try {
  session = createSession(await loadEngine(), {
    reset: "B",
    texmf: { kind: "nodefs", root: resolve(root, "build/xetex/texmf-view") },
    fmt: await readFile(resolve(root, "build/xetex/xelatex.fmt")),
  });
  const request = (source) => ({ source, main: "zh-Hans", languages: [] });
  const result = await session.compile(request(latin));
  assert.equal(result.status, "ok", result.log + result.dvipdfmxStderr);
  assert.ok(result.pdf?.length);
  const svg = await pdfToSvg(result.pdf);
  assert.equal(svg.rc, 0);
  assert.ok(svg.svg.includes("<path"));
  const out = resolve(root, "build/xetex/smoke-out/latin-smoke");
  await mkdir(out, { recursive: true });
  await writeFile(resolve(out, "main.pdf"), result.pdf);
  await writeFile(resolve(out, "main.svg"), svg.svg);
  await writeFile(resolve(out, "main.log"), result.log);
  console.log("PASS latin-smoke");

  const empty = await session.compile(request(String.raw`\documentclass{article}\begin{document}\end{document}`));
  assert.equal(empty.texRc, 0, empty.log);
  assert.ok(empty.log.includes("No pages of output."));
  assert.equal(empty.status, "no-output", empty.log);
  assert.equal(empty.xdv, null);
  assert.equal(empty.dvipdfmxRc, null);
  assert.equal(empty.pdf, null);
  console.log("PASS no-output");

  const saved = process.exitCode;
  process.exitCode = 7;
  try {
    const bad = await session.compile(request(String.raw`\documentclass{standalone}\begin{document}\undefinedcs\end{document}`));
    assert.equal(bad.status, "tex-error", bad.log);
    assert.equal(process.exitCode, 7);
    const good = await session.compile(request(latin));
    assert.equal(good.status, "ok", good.log + good.dvipdfmxStderr);
    assert.equal(process.exitCode, 7);
  } finally {
    process.exitCode = saved;
  }
  console.log("PASS exit-code-isolation");
  allPass = true;
} catch (error) {
  console.error(error);
} finally {
  session?.close();
}
process.exit(allPass ? 0 : 1);
