import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PYTHON } from "./python.mjs";
import { createSession, loadFontPack } from "./runtime.mjs";
import { startWorker, loadWorkerInputs, caseEnvironment } from "./worker-host.mjs";
import { pdfToSvg } from "./svg.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
export const PRODUCER_FILES = [
  "tests/xetex/matrix-produce.mjs", "tests/xetex/runtime.mjs", "tests/xetex/worker-host.mjs",
  "tests/xetex/svg.mjs", "tests/xetex/inspect.py", "tests/xetex/header.mjs", "tests/xetex/python.mjs",
];
const outputFiles = ["raw-result.json", "main.log", "xdvipdfmx.stderr", "main.pdf", "main.svg", "inspection.json"];

function validateRaw(raw) {
  assert.ok(raw && typeof raw === "object" && raw.result && typeof raw.result === "object", "missing raw result");
  const { result, inspection, svg } = raw;
  assert.equal(typeof result.status, "string", "missing raw status");
  assert.equal(typeof result.log, "string", "missing raw log");
  assert.equal(typeof result.dvipdfmxStderr, "string", "missing converter stderr");
  assert.ok(result.pdf === null || result.pdf instanceof Uint8Array, "invalid raw PDF");
  assert.ok(result.xdv === null || Number.isSafeInteger(result.xdv) && result.xdv >= 0, "invalid XDV length");
  if (result.status === "ok") {
    assert.ok(result.pdf?.length, "successful raw output requires a PDF");
    assert.ok(inspection && typeof inspection === "object", "successful raw output requires inspection");
    assert.ok(svg && Number.isInteger(svg.rc) && typeof svg.svg === "string", "successful raw output requires SVG output");
  } else {
    assert.equal(result.pdf, null, "non-success raw output has a PDF");
    assert.equal(inspection, null, "non-success raw output has inspection");
    assert.equal(svg, null, "non-success raw output has SVG output");
  }
}

export async function writeRawOutput(directory, raw) {
  validateRaw(raw);
  await mkdir(directory, { recursive: true });
  // The completion record is removed first and published after every member.
  for (const name of outputFiles) await rm(resolve(directory, name), { force: true });
  await writeFile(resolve(directory, "main.log"), raw.result.log);
  await writeFile(resolve(directory, "xdvipdfmx.stderr"), raw.result.dvipdfmxStderr);
  if (raw.result.pdf !== null) await writeFile(resolve(directory, "main.pdf"), raw.result.pdf);
  if (raw.inspection !== null) await writeFile(resolve(directory, "inspection.json"), JSON.stringify(raw.inspection, null, 2) + "\n");
  if (raw.svg !== null) await writeFile(resolve(directory, "main.svg"), raw.svg.svg);
  const metadata = { schemaVersion: 1,
    result: { ...raw.result, pdf: raw.result.pdf?.length ?? null },
    inspection: raw.inspection !== null,
    svg: raw.svg === null ? null : { rc: raw.svg.rc, bytes: Buffer.byteLength(raw.svg.svg) } };
  const temporary = resolve(directory, `raw-result.json.tmp-${randomUUID()}`);
  try {
    await writeFile(temporary, JSON.stringify(metadata, null, 2) + "\n", { flag: "wx" });
    await rename(temporary, resolve(directory, "raw-result.json"));
  } finally { await rm(temporary, { force: true }); }
}

async function member(directory, name) {
  const path = resolve(directory, name);
  assert.ok((await lstat(path)).isFile(), `raw member is not a regular file: ${name}`);
  return readFile(path);
}

async function absent(directory, name) {
  const info = await lstat(resolve(directory, name)).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  assert.equal(info, null, `unexpected stale raw member: ${name}`);
}

function decodeUtf8(bytes, name) {
  const text = bytes.toString("utf8");
  assert.ok(bytes.equals(Buffer.from(text, "utf8")), `invalid UTF-8 raw member: ${name}`);
  return text;
}

export async function readRawOutput(directory) {
  const metadata = JSON.parse(decodeUtf8(await member(directory, "raw-result.json"), "raw-result.json"));
  assert.equal(metadata.schemaVersion, 1, "unsupported raw schema");
  assert.ok(metadata.result && typeof metadata.result === "object", "missing raw result metadata");
  assert.equal(typeof metadata.inspection, "boolean", "missing inspection state");
  const log = decodeUtf8(await member(directory, "main.log"), "main.log");
  const stderr = decodeUtf8(await member(directory, "xdvipdfmx.stderr"), "xdvipdfmx.stderr");
  assert.equal(log, metadata.result.log, "raw log differs from completion record");
  assert.equal(stderr, metadata.result.dvipdfmxStderr, "raw stderr differs from completion record");
  let pdf = null, inspection = null, svg = null;
  if (metadata.result.pdf !== null) {
    assert.ok(Number.isSafeInteger(metadata.result.pdf) && metadata.result.pdf > 0, "invalid PDF length");
    pdf = new Uint8Array(await member(directory, "main.pdf"));
    assert.equal(pdf.length, metadata.result.pdf, "raw PDF length differs");
  } else await absent(directory, "main.pdf");
  if (metadata.inspection) inspection = JSON.parse(decodeUtf8(await member(directory, "inspection.json"), "inspection.json"));
  else await absent(directory, "inspection.json");
  if (metadata.svg !== null) {
    assert.ok(metadata.svg && Number.isInteger(metadata.svg.rc) && Number.isSafeInteger(metadata.svg.bytes) && metadata.svg.bytes >= 0, "invalid SVG metadata");
    const bytes = await member(directory, "main.svg");
    assert.equal(bytes.length, metadata.svg.bytes, "raw SVG length differs");
    svg = { rc: metadata.svg.rc, svg: decodeUtf8(bytes, "main.svg") };
  } else await absent(directory, "main.svg");
  const raw = { result: { ...metadata.result, pdf }, inspection, svg };
  validateRaw(raw);
  return raw;
}

export async function openProducer({ engineKind, reset, engineDirectory }) {
  assert.ok(["session", "worker"].includes(engineKind), "unknown producer engine");
  let session;
  try {
    if (engineKind === "worker") {
      const host = startWorker(resolve(root, "build/cjk/xetex.worker.js"));
      session = { close: () => host.terminate() };
      const inputs = await loadWorkerInputs();
      host.post({ ...inputs, fontPacks: [] });
      await host.next("ready");
      session.addFontPack = async language => {
        host.post({ type: "addFontPack", ...inputs.fontPacks.find(pack => pack.language === language) });
        const response = await host.next("font-pack-added");
        assert.equal(response.language, language);
      };
      session.compile = async request => {
        const start = performance.now();
        host.post({ type: "compile", id: "matrix", source: request.source, languages: request.languages,
          env: caseEnvironment(request) });
        const response = await host.next("result");
        assert.equal(response.id, "matrix");
        const log = response.log;
        return { status: response.status, reason: response.reason, log,
          pdf: response.pdf ? new Uint8Array(response.pdf) : null, xdv: null,
          ...response.metrics, compileMs: performance.now() - start,
          fallbackLines: log.split("\n").filter(line => line.startsWith("texkit-font-fallback:")),
          missingGlyphs: log.split("\n").filter(line => line.startsWith("Missing character: There is no ") && !line.includes(" in font nullfont!")),
          dvipdfmxStderr: log.split("\n").filter(line => line.startsWith("xdvipdfmx: ")).map(line => line.slice(11)).join("\n") };
      };
    } else {
      const [wasm, texmfConfig, fontConfig] = await Promise.all([
        readFile(resolve(engineDirectory, "xetex.wasm")), readFile(resolve(root, "config/xetex/texmf.cnf")),
        readFile(resolve(root, "config/xetex/fonts.conf")),
      ]);
      const engine = { module: await WebAssembly.compile(wasm), factory: require(resolve(engineDirectory, "xetex.js")), texmfConfig, fontConfig };
      session = createSession(engine, { reset, texmf: { kind: "nodefs", root: resolve(root, "build/xetex/texmf-view") },
        fmt: await readFile(resolve(engineDirectory, "xelatex.fmt")) });
    }
    const installed = new Set();
    return {
      async produce(c, source) {
        for (const language of c.languages) {
          if (installed.has(language)) continue;
          if (engineKind === "worker") await session.addFontPack(language);
          else session.addFontPack(language, await loadFontPack(language));
          installed.add(language);
        }
        const compiled = await session.compile({ source, main: c.main, languages: c.languages, env: c.env, record: true });
        const result = { ...JSON.parse(JSON.stringify({ ...compiled, pdf: null, xdv: compiled.xdv?.length ?? null })), pdf: compiled.pdf };
        let inspection = null, svg = null;
        if (result.status === "ok") {
          // The inspector consumes a filename; the temporary PDF is removed on every exit.
          const temporary = await mkdtemp(resolve(tmpdir(), "matrix-inspect-"));
          try {
            const path = resolve(temporary, "main.pdf");
            await writeFile(path, result.pdf);
            inspection = JSON.parse(execFileSync(PYTHON, [resolve(root, "tests/xetex/inspect.py"), path],
              { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
            svg = await pdfToSvg(result.pdf);
          } finally { await rm(temporary, { recursive: true, force: true }); }
        }
        const raw = { result, inspection, svg };
        validateRaw(raw);
        return raw;
      },
      close: () => session.close(),
    };
  } catch (error) {
    await session?.close();
    throw error;
  }
}
