import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { CASES } from "./cases.mjs";
import { GUARD, assembleXetexDocument } from "./header.mjs";
import { startWorker, loadWorkerInputs, caseEnvironment } from "./worker-host.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(root, "build/cjk/worker-tests");
const path = resolve(root, "build/cjk/xetex.worker.js");
const base = CASES.find(c => c.id === "base-zh");
const japanese = CASES.find(c => c.id === "base-ja");
const missing = CASES.find(c => c.id === "missing-glyph-outside");
const hash = bytes => createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
const checks = [], samples = [];
let inputs;
function pdfImageSource() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] /Resources <<>> /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\n\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += "xref\n0 5\n0000000000 65535 f \n";
  pdf += offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const writes = pdf.trimEnd().split("\n").map(line =>
    String.raw`\immediate\write\pdfstream{${line.endsWith(" ") ? line.trimEnd() + String.raw`\space` : line}}`).join("\n");
  return String.raw`\documentclass{article}
\begin{document}
\newwrite\pdfstream
\immediate\openout\pdfstream=picture.pdf
\begingroup\catcode37=12
${writes}
\endgroup
\immediate\closeout\pdfstream
\XeTeXpdffile "picture.pdf"
\end{document}
`;
}
const capSource = String.raw`\documentclass{standalone}
\begin{document}
\newcount\sizecount\sizecount=1
\loop\font\x="[/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf]" at \the\sizecount pt
\advance\sizecount by 1\ifnum\sizecount<4001\repeat
A
\end{document}
`;

async function check(id, fn) {
  try { await fn(); checks.push({ id, passed: true }); console.log(`PASS ${id}`); }
  catch (error) { checks.push({ id, passed: false, failure: error.stack }); throw error; }
}
async function open(languages) {
  const host = startWorker(path);
  host.post({ ...inputs, fontPacks: inputs.fontPacks.filter(pack => !languages || languages.includes(pack.language)) });
  await host.next("ready");
  return host;
}
async function withHost(fn, languages) {
  const host = await open(languages);
  try { return await fn(host); } finally { await host.terminate(); }
}
async function compile(host, c, overrides = {}) {
  host.post({ type: "compile", id: c.id, source: assembleXetexDocument(c), languages: c.languages,
    env: caseEnvironment(c), ...overrides });
  const result = await host.next("result");
  assert.equal(result.id, c.id);
  return result;
}
function verifyStack(result) {
  assert.equal(result.metrics.stackResets.length, result.metrics.streamCounts.length);
  for (const reset of result.metrics.stackResets) {
    assert.equal(reset.current, reset.initial, "worker must restore the wasm stack pointer");
  }
}
function verify(result, status = "ok") {
  assert.equal(result.status, status, result.log);
  assert.ok(result.metrics && result.metrics.peakMemoryBytes <= 268435456);
  for (const item of result.metrics.streamCounts) assert.equal(item.before, item.afterCleanup);
  if (status === "ok") { assert.ok(result.pdf?.byteLength); assert.equal(result.metrics.streamCounts.length, 2); }
  else assert.equal(result.pdf, null);
}
async function cold(c, overrides) {
  return withHost(async host => { const r = await compile(host, c, overrides); verify(r); return hash(r.pdf); });
}
async function normal(host, expected) { const r = await compile(host, base); verify(r); verifyStack(r); assert.equal(hash(r.pdf), expected); }
function invalid(result, reason) {
  assert.equal(result.status, "engine-error"); assert.equal(result.reason, reason);
  assert.equal(result.pdf, null); assert.equal(result.metrics, null);
  assert.equal(result.log.split("texkit-worker-notes: begin").length, 2);
  assert.equal(result.log.split("texkit-worker-notes: end").length, 2);
  assert.match(result.log, /^texkit-worker: .+/m);
  assert.ok(!/^!/m.test(result.log));
}

async function main() {
  const probe = startWorker(path); await probe.terminate();
  inputs = await loadWorkerInputs();
  const baseline = await cold(base);
  await check("init-ok", () => withHost(host => normal(host, baseline)));
  await check("protocol-pdf-image-unavailable", () => withHost(async host => {
    const r = await compile(host, base, { source: pdfImageSource() });
    verify(r, "tex-error"); verifyStack(r);
    assert.match(r.log.split("\n").find(line => line.startsWith("!")), /^! Unable to load picture or PDF file 'picture\.pdf'/);
    await normal(host, baseline);
  }));
  const badInputs = [
    ["init-core-dotdot", init => { init.core[0][0] = "../x"; }],
    ["init-delta-absolute", init => { init.delta.find(([name]) => name.startsWith("texmf-dist/"))[0] = "/etc/x"; }, "invalid member path"],
    ["init-delta-outside", init => { init.delta.find(([name]) => name.startsWith("texmf-dist/"))[0] = "texmf-dist/../x"; }, "invalid member path"],
    ["init-core-unmapped", init => {
      const item = init.delta.find(([name]) => name === "texkit/core-paths.tsv");
      item[1] = new TextEncoder().encode(new TextDecoder().decode(item[1]).split("\n").slice(1).join("\n")).buffer;
    }],
    ["init-core-collision", init => {
      const mapping = new TextDecoder().decode(init.delta.find(([name]) => name === "texkit/core-paths.tsv")[1]);
      const target = mapping.split("\n").map(line => line.split("\t")[1]).find(path => path && path !== "-");
      init.delta.push(["texmf-dist/" + target, new ArrayBuffer(1)]);
    }],
  ];
  for (const [id, poison, expectedMessage] of badInputs) await check(id, async () => {
    const host = startWorker(path);
    try {
      const init = structuredClone(inputs); poison(init); host.post(init);
      const { message } = await host.next("init-error");
      if (expectedMessage) assert.equal(message, expectedMessage);
      else assert.ok(message);
      invalid(await compile(host, base), "not-ready");
    } finally { await host.terminate(); }
  });
  await check("protocol-compile-before-init", async () => {
    const host = startWorker(path);
    try { invalid(await compile(host, base), "not-ready"); host.post(inputs); await host.next("ready"); await normal(host, baseline); }
    finally { await host.terminate(); }
  });
  await check("protocol-language-missing", () => withHost(async host => {
    invalid(await compile(host, japanese), "invalid-request"); await normal(host, baseline);
  }, ["zh-Hans"]));
  await check("protocol-env-outside", () => withHost(async host => {
    invalid(await compile(host, base, { env: caseEnvironment(japanese) }), "invalid-request"); await normal(host, baseline);
  }));
  await check("protocol-env-disabled", () => withHost(async host => {
    const c = CASES.find(c => c.id === "guard-expandafter-inner");
    const r = await compile(host, c, { env: { TEXKIT_FONT_FALLBACK: null, TEXKIT_FONT_FALLBACK_BOLD: null } });
    verify(r, "tex-error"); verifyStack(r);
    assert.match(r.log.split("\n").find(line => line.startsWith("!")), /^! Package fontspec Error/);
    assert.ok(!r.log.includes("texkit-font-fallback:")); await normal(host, baseline);
  }));
  await check("protocol-env-half-disabled", () => withHost(async host => {
    invalid(await compile(host, base, { env: { ...caseEnvironment(base), TEXKIT_FONT_FALLBACK: null } }), "invalid-request");
    await normal(host, baseline);
  }));
  await check("protocol-duplicate-pack", () => withHost(async host => {
    host.post({ type: "addFontPack", ...inputs.fontPacks[0] });
    assert.equal((await host.next("font-pack-error")).language, "zh-Hans"); await normal(host, baseline);
  }));
  await check("protocol-log-section", () => withHost(async host => {
    const r = await compile(host, CASES.find(c => c.id === "ctex-default-fontset")); verify(r);
    assert.equal(r.log.split("texkit-worker-notes: begin").length, 2);
    assert.equal(r.log.split("texkit-worker-notes: end").length, 2);
    const section = r.log.split("texkit-worker-notes: begin\n")[1].split("texkit-worker-notes: end")[0];
    assert.ok(section.includes("texkit-font-fallback:")); assert.ok(!/^!/m.test(section));
  }));
  await check("lc-worker-aba", () => withHost(async host => {
    const a = await compile(host, base), b = await compile(host, japanese), again = await compile(host, base);
    [a, b, again].forEach(r => verify(r)); assert.equal(hash(a.pdf), baseline); assert.equal(hash(again.pdf), baseline);
    assert.equal(hash(b.pdf), await cold(japanese));
  }));
  await check("lc-worker-hidden", () => withHost(async host => {
    const cases = ["Noto Sans CJK JP", "[NotoSansCJKjp-Regular.otf]", "[/texkit-fonts/ja/NotoSansCJKjp-Regular.otf]"].map(name => ({
      ...base, body: String.raw`\font\x="${name}" at 10pt \tikz\node{\x \char"4E2D};`,
    }));
    const before = [];
    for (const c of cases) { const r = await compile(host, c); verify(r); assert.ok(r.log.includes("texkit-font-fallback:")); before.push(hash(r.pdf)); }
    host.post({ type: "addFontPack", ...inputs.fontPacks.find(pack => pack.language === "ja") }); await host.next("font-pack-added");
    for (let i = 0; i < cases.length; i++) { const r = await compile(host, cases[i]); verify(r); assert.equal(hash(r.pdf), before[i]); }
  }, ["zh-Hans"]));
  await check("lc-worker-memory-cap", () => withHost(async host => {
    const r = await compile(host, base, { source: capSource }); verify(r, "engine-error");
    assert.equal(r.reason, "memory"); assert.equal(r.metrics.peakMemoryBytes, 268435456); await normal(host, baseline);
  }));
  await check("lc-worker-error-recovery", () => withHost(async host => {
    const r = await compile(host, missing); verify(r, "tex-error"); verifyStack(r); await normal(host, baseline);
  }));
  await check("lc-worker-no-output", () => withHost(async host => {
    const r = await compile(host, base, { source: String.raw`\documentclass{article}\begin{document}\end{document}` });
    verify(r, "no-output"); assert.deepEqual(r.metrics.streamCounts.map(item => item.applet), ["xelatex"]);
    verifyStack(r); await normal(host, baseline);
  }));
  await check("lc-worker-request-isolation", () => withHost(async host => {
    const disabled = { ...base, env: { TEXKIT_FONT_FALLBACK: null, TEXKIT_FONT_FALLBACK_BOLD: null } };
    const sequence = [base, disabled, japanese, base];
    const coldHashes = [];
    for (const c of sequence) coldHashes.push(await cold(c));
    for (let i = 0; i < sequence.length; i++) {
      const r = await compile(host, sequence[i]); verify(r); verifyStack(r); assert.equal(hash(r.pdf), coldHashes[i]);
    }
    const r = await compile(host, missing); verify(r, "tex-error"); verifyStack(r); await normal(host, baseline);
  }));
  await check("lc-worker-50-runs", () => withHost(async host => {
    await normal(host, baseline);
    for (let i = 1; i <= 50; i++) {
      let r = await compile(host, base); verify(r); verifyStack(r); assert.equal(hash(r.pdf), baseline);
      assert.ok(r.metrics.resetMs < 100, `reset took ${r.metrics.resetMs} ms`);
      const sample = { run: i, ...r.metrics }; r = null;
      sample.rss = (await host.collect()).rss; samples.push(sample);
      if (i % 5 === 0) console.log(`SAMPLE ${i}: rss=${sample.rss} resetMs=${sample.resetMs}`);
    }
    assert.ok(samples[49].rss - samples[4].rss <= 8388608);
    const medians = [];
    for (let at = 0; at < 50; at += 5) medians.push(samples.slice(at, at + 5).map(s => s.rss).sort((a,b) => a-b)[2]);
    assert.ok(!medians.slice(-5).every((value, i, last) => i === 0 || value > last[i - 1]));
    await writeFile(resolve(output, "samples.json"), JSON.stringify({ samples, medians }, null, 2) + "\n");
  }));
}

try { await mkdir(output, { recursive: true }); await main(); }
catch (error) { console.error(error); process.exitCode = 1; }
finally { await writeFile(resolve(output, "summary.json"), JSON.stringify({ checks, samples }, null, 2) + "\n"); }
