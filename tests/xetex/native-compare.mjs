import assert from "node:assert/strict";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CASES } from "./cases.mjs";
import { coreCorpusCases, assembleMatrixDocument, validateCoreEvidence, expectedRuntimeStatus } from "./matrix.mjs";
import { SOURCE_DATE_EPOCH } from "./runtime.mjs";
import { pdfToSvg } from "./svg.mjs";
import { PYTHON } from "./python.mjs";
import { readCaseFile, selectNativeCases } from "./smoke-subset.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function svgBytes(svg) {
  return Buffer.from(svg.replace(/<!--[\s\S]*?-->/g, ""), "utf8");
}

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const xml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

async function run(binary, args, directory, env, name, allowFailure = false) {
  const result = spawnSync(binary, args, { cwd: directory, env, encoding: "utf8",
    timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
  await writeFile(resolve(directory, name + ".stdout.log"), result.stdout ?? "");
  await writeFile(resolve(directory, name + ".stderr.log"), result.stderr ?? "");
  if (result.error) throw result.error;
  assert.equal(result.signal, null, `${name} signal: ${result.signal}`);
  if (!allowFailure) assert.equal(result.status, 0, `${name}: ${result.stdout}\n${result.stderr}`);
  return { rc: result.status };
}

async function main() {
  const args = process.argv.slice(2);
  let stage, onlyFile;
  let output = resolve(root, "build/xetex/native-out"), matrix = resolve(root, "build/xetex/matrix-out");
  for (let i = 0; i < args.length; i++) {
    const option = args[i], value = args[++i];
    assert.ok(value && !value.startsWith("--"), "missing native option value");
    if (option === "--stage") stage = value;
    else if (option === "--only-file") onlyFile = resolve(root, value);
    else if (option === "--out") output = resolve(root, value);
    else if (option === "--matrix-out") matrix = resolve(root, value);
    else throw new Error("unknown native option: " + option);
  }
  assert.ok(["native", "compare"].includes(stage), "unknown stage");
  const texlive = process.env.TEXLIVE_ROOT ?? resolve(process.env.HOME, "texlive/2025");
  const allCases = [...CASES, ...await coreCorpusCases()];
  const selected = onlyFile ? selectNativeCases(allCases, await readCaseFile(onlyFile)) : allCases.filter(c => c.native || c.core);
  assert.ok(selected.length, "no native comparison cases");
  const summary = JSON.parse(await readFile(resolve(matrix, "summary.json"), "utf8"));
  const records = [];
  await mkdir(output, { recursive: true });
  for (const c of selected) {
    const nativeExpect = c.nativeReference?.expect ?? c.expect;
    const nativeStatus = expectedRuntimeStatus(nativeExpect);
    const record = { id: c.id, languages: c.languages, passed: false,
      comparison: c.nativeReference?.mode ?? "same-source", referenceReason: c.nativeReference?.reason };
    const directory = resolve(output, c.id);
    const temporary = await mkdtemp(resolve(tmpdir(), "xetex-native-"));
    try {
      if (!c.core) assert.equal(c.expect.status, "ok", "native comparisons require a successful document");
      assert.equal(c.expect.fallback, "none", "native comparisons must not use fallback");
      assert.ok(summary.cases.some((item) => item.id === c.id && item.passed), "matrix case did not pass");
      await mkdir(directory, { recursive: true });
      const source = await readFile(resolve(matrix, c.id, "main.tex"));
      assert.deepEqual(source, Buffer.from(assembleMatrixDocument(c)), "matrix source is stale");
      if (!c.nativeControlOnly && !c.core) {
        assert.deepEqual(source, await readFile(resolve(root, "tests/xetex/golden", c.id + ".tex")));
      }
      record.sourceSha256 = hash(source);
      const redirect = await readFile(resolve(root, "closure/fmt-font-redirect.tex"));
      const nativeSource = Buffer.concat([redirect, Buffer.from("\n"), source]);
      record.nativeSourceSha256 = hash(nativeSource);
      if (stage === "native") {
        await writeFile(resolve(directory, "main.source.tex"), source);
        await writeFile(resolve(directory, "main.tex"), nativeSource);
        const config = resolve(temporary, "fonts.conf");
        const fontDirectories = c.languages.map((language) => resolve(root, "build/xetex/fonts", language));
        await writeFile(config, '<?xml version="1.0"?>\n<fontconfig>\n'
          + fontDirectories.map((path) => `  <dir>${xml(path)}</dir>\n`).join("")
          + `  <cachedir>${xml(resolve(temporary, "cache"))}</cachedir>\n</fontconfig>\n`);
        const env = { ...process.env, FONTCONFIG_FILE: config, FONTCONFIG_PATH: temporary,
          TEXMFVAR: resolve(temporary, "texmf-var"), SOURCE_DATE_EPOCH, FORCE_SOURCE_DATE: "1" };
        record.tex = await run(resolve(texlive, "bin/x86_64-linux/xelatex"), [
          "--fmt=xelatex", "--progname=xelatex", "--no-pdf", "--interaction=nonstopmode",
          "--halt-on-error", "--no-shell-escape", "main.tex",
        ], directory, env, "xelatex", c.core);
        const log = await readFile(resolve(directory, "main.log"), "utf8");
        const status = record.tex.rc !== 0 ? "tex-error"
          : existsSync(resolve(directory, "main.xdv")) ? "ok" : "no-output";
        record.status = status;
        if (c.core) assert.equal(status, nativeStatus, `native core status: ${c.id}`);
        if (c.core && status !== "ok") validateCoreEvidence(c, { status, log });
        if (status === "ok") {
        record.converter = await run(resolve(texlive, "bin/x86_64-linux/xdvipdfmx"),
          ["-o", "main.pdf", "main.xdv"], directory, env, "xdvipdfmx");
        const pdf = await readFile(resolve(directory, "main.pdf"));
        assert.ok(pdf.length, "native PDF is empty");
        record.pdf = { native: { bytes: pdf.length, sha256: hash(pdf) } };
        // The native image supplies TeX only; PDF inspection runs in the comparison toolchain.
        if (c.core) record.inspectionPending = true;
        }
      } else {
        assert.deepEqual(await readFile(resolve(directory, "main.source.tex")), source,
          "native PDF source differs from the session source");
        assert.deepEqual(await readFile(resolve(directory, "main.tex")), nativeSource,
          "native font redirect differs from the shared source");
        if (c.core) {
          const reference = JSON.parse(await readFile(resolve(directory, "native-result.json"), "utf8"));
          assert.ok(reference.passed, "native core result did not pass");
          assert.equal(reference.status, nativeStatus);
        }
        if (nativeStatus === "ok") {
        const nativePdf = await readFile(resolve(directory, "main.pdf"));
        const wasmPdf = c.nativeReference ? null : await readFile(resolve(matrix, c.id, "main.pdf"));
        record.pdf = { native: { bytes: nativePdf.length, sha256: hash(nativePdf) },
          wasm: wasmPdf ? { bytes: wasmPdf.length, sha256: hash(wasmPdf) } : null };
        const native = await pdfToSvg(nativePdf);
        const wasm = wasmPdf ? await pdfToSvg(wasmPdf) : null;
        if (c.core) {
          const inspection = spawnSync(PYTHON, [resolve(root, "tests/xetex/inspect.py"), resolve(directory, "main.pdf")],
            { encoding: "utf8" });
          assert.equal(inspection.status, 0, inspection.stderr);
          record.inspection = JSON.parse(inspection.stdout);
          validateCoreEvidence({ ...c, expect: nativeExpect }, { status: nativeStatus, log: await readFile(resolve(directory, "main.log"), "utf8"),
            dvipdfmxStderr: await readFile(resolve(directory, "xdvipdfmx.stderr.log"), "utf8") }, record.inspection, native);
        }
        for (const result of [native, wasm].filter(Boolean)) {
          assert.equal(result.rc, 0);
          assert.ok(result.svg.includes("<path"));
          assert.ok(!result.svg.includes("<text"));
        }
        await writeFile(resolve(directory, "native.svg"), native.svg);
        if (wasm) await writeFile(resolve(directory, "wasm.svg"), wasm.svg);
        const n = svgBytes(native.svg), w = wasm ? svgBytes(wasm.svg) : null;
        await writeFile(resolve(directory, "native.compared.svg"), n);
        if (w) await writeFile(resolve(directory, "wasm.compared.svg"), w);
        record.svg = { native: { bytes: n.length, sha256: hash(n) }, wasm: w ? { bytes: w.length, sha256: hash(w) } : null };
        if (w && !n.equals(w)) {
          let offset = 0;
          while (offset < Math.min(n.length, w.length) && n[offset] === w[offset]) offset++;
          record.difference = { offset, native: n.subarray(offset, offset + 80).toString(),
            wasm: w.subarray(offset, offset + 80).toString() };
          throw new Error(`SVG bytes differ at offset ${offset}`);
        }
        }
      }
      record.passed = true;
      console.log(`PASS ${c.id} ${stage}`);
    } catch (error) {
      record.failure = error.stack ?? String(error);
      console.error(`FAIL ${c.id}: ${record.failure}`);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
    await writeFile(resolve(directory, `${stage}-result.json`), JSON.stringify(record, null, 2) + "\n");
    records.push(record);
  }
  await writeFile(resolve(output, `${stage}-summary.json`), JSON.stringify({ stage, cases: records }, null, 2) + "\n");
  return records.every((record) => record.passed);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { process.exit(await main() ? 0 : 1); }
  catch (error) { console.error(error); process.exit(1); }
}
