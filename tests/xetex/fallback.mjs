import assert from "node:assert/strict";
import { PYTHON } from "./python.mjs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEngine, createSession, loadFontPack } from "./runtime.mjs";
import { pdfToSvg } from "./svg.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(root, "build/xetex/fallback-out");
const regular = "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf";
const bold = "/texkit-fonts/zh-Hans/NotoSansCJKsc-Bold.otf";
const sc = "NotoSansCJKsc-Regular", scBold = "NotoSansCJKsc-Bold";
const han = "\u4e2d", heavy = "\u7c97";
const missingEnv = { TEXKIT_FONT_FALLBACK: null, TEXKIT_FONT_FALLBACK_BOLD: null };
const cases = [
  { id: "fb-name", body: String.raw`\font\x="Nonexistent Sans" at 10pt \x ${han}`,
    fallback: [["Nonexistent Sans", regular]], runs: [[han, sc]] },
  { id: "fb-file", body: String.raw`\font\x="[nonexistent.otf]" at 10pt \x ${han}`,
    fallback: [["[nonexistent.otf]", regular]], runs: [[han, sc]] },
  { id: "fb-tfm-untouched", body: String.raw`\font\x=nonexistentxyz at 10pt \x A`,
    status: "tex-error", firstError: "not loadable: Metric (TFM) file", fallback: [] },
  { id: "fb-style-suffix", body: String.raw`\font\x="Nonexistent Sans/B" at 10pt \x ${heavy}`,
    fallback: [["Nonexistent Sans/B", bold]], runs: [[heavy, scBold]] },
  { id: "fb-keyword", body: String.raw`\font\r="SimSun" at 10pt \font\b="SimSun Bold" at 10pt \r ${han}\b ${heavy}`,
    fallback: [["SimSun", regular], ["SimSun Bold", bold]], runs: [[han, sc], [heavy, scBold]] },
  { id: "fb-nfss-bold", preamble: String.raw`\usepackage{xeCJK}\setCJKmainfont{SimSun}`,
    body: String.raw`${han}\textbf{${heavy}}`, runs: [[han, sc], [heavy, scBold]], trace: true },
  ...["[simhei.ttf]", "Nonexistent Sans"].flatMap((request) => [false, true].map((reverse) => ({
    id: `fb-reuse-${request === "Nonexistent Sans" ? "name-" : ""}${reverse ? "bold-first" : "regular-first"}`,
    body: (reverse
      ? String.raw`\expandafter\font\csname TU/Probe/b/n/10\endcsname="${request}" at 10pt \expandafter\font\csname TU/Probe/m/n/10\endcsname="${request}" at 10pt`
      : String.raw`\expandafter\font\csname TU/Probe/m/n/10\endcsname="${request}" at 10pt \expandafter\font\csname TU/Probe/b/n/10\endcsname="${request}" at 10pt`)
      + String.raw`\expandafter\font\csname TU/ProbeAgain/m/n/10\endcsname="${request}" at 10pt \font\actual="[${regular}]" at 10pt`
      + String.raw`\csname TU/Probe/m/n/10\endcsname ${han}\csname TU/Probe/b/n/10\endcsname ${heavy}`,
    runs: [[han, sc], [heavy, scBold]], trace: true, reuse: true,
  }))),
  { id: "fb-inert", body: String.raw`\font\x="Nonexistent Sans" at 10pt \x A`,
    env: missingEnv, status: "tex-error", firstError: "not loadable", fallback: [] },
  { id: "fb-fontconfig-alias", body: String.raw`\font\x="SimSun" at 10pt \x A`,
    env: missingEnv, alias: true, status: "tex-error", firstError: "not loadable", fallback: [] },
  { id: "fb-iffontexists", preamble: String.raw`\usepackage{fontspec}`,
    body: String.raw`\IfFontExistsTF{Nonexistent Font XYZ}{\typeout{EXISTS-MISSING=YES}}{\typeout{EXISTS-MISSING=NO}}\IfFontExistsTF{Noto Sans CJK SC}{\typeout{EXISTS-BUILTIN=YES}}{\typeout{EXISTS-BUILTIN=NO}}Hello`,
    markers: ["EXISTS-MISSING=YES", "EXISTS-BUILTIN=YES"] },
];

function inspectPdf(path) {
  return JSON.parse(execFileSync(PYTHON, [
    resolve(root, "tests/xetex/inspect.py"), path,
  ], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
}

let allPass = false;
try {
  const engine = await loadEngine();
  const fmt = await readFile(resolve(root, "build/xetex/xelatex.fmt"));
  const pack = await loadFontPack("zh-Hans");
  const summaries = [];
  for (const c of cases) {
    const source = String.raw`\documentclass{standalone}` + "\n" + (c.preamble ?? "")
      + "\n" + String.raw`\tracinglostchars=3\begin{document}` + "\n" + c.body
      + "\n" + String.raw`\end{document}` + "\n";
    const directory = resolve(out, c.id);
    await mkdir(directory, { recursive: true });
    await writeFile(resolve(directory, "main.tex"), source);
    let selected = engine;
    if (c.alias) {
      selected = { ...engine, fontConfig: new TextEncoder().encode(new TextDecoder().decode(engine.fontConfig)
        .replace("</fontconfig>", "<alias><family>SimSun</family><prefer><family>Noto Sans CJK SC</family></prefer></alias></fontconfig>")) };
    }
    const session = createSession(selected, { reset: "B", fmt,
      texmf: { kind: "nodefs", root: resolve(root, "build/xetex/texmf-view") } });
    session.addFontPack("zh-Hans", pack);
    let result;
    try {
      result = await session.compile({ source, main: "zh-Hans", languages: ["zh-Hans"],
        env: { TEXKIT_FONT_FALLBACK_TRACE: "1", ...c.env }, record: true });
    } finally { session.close(); }
    await writeFile(resolve(directory, "main.log"), result.log);
    await writeFile(resolve(directory, "xdvipdfmx.stderr"), result.dvipdfmxStderr);
    let passed = false, failure = null, inspection = null;
    const trace = result.log.split("\n").filter((line) => line.startsWith("texkit-font-fallback-trace:"));
    try {
      assert.equal(result.status, c.status ?? "ok", result.log + result.dvipdfmxStderr);
      assert.ok(result.peakMemoryBytes <= 268435456);
      if (c.firstError) {
        const first = result.log.split("\n").find((line) => line.startsWith("!")) ?? "";
        assert.ok(first.includes(c.firstError), first);
      }
      if (c.fallback) {
        assert.deepEqual([...new Set(result.fallbackLines)].sort(),
          c.fallback.map(([request, actual]) => `texkit-font-fallback: "${request}" -> "${actual}"`).sort());
      }
      if (result.status === "ok") {
        assert.equal(result.texRc, 0);
        assert.equal(result.dvipdfmxRc, 0);
        const pdf = resolve(directory, "main.pdf");
        await writeFile(pdf, result.pdf);
        inspection = inspectPdf(pdf);
        await writeFile(resolve(directory, "inspection.json"), JSON.stringify(inspection, null, 2) + "\n");
        for (const [text, face] of c.runs ?? []) {
          assert.ok(inspection.faces.includes(face), `missing face: ${face}`);
          assert.ok(inspection.runs.some((r) => r.face === face && r.text.includes(text)),
            `missing run ${text} in ${face}: ${JSON.stringify(inspection.runs)}`);
        }
        for (const marker of c.markers ?? []) assert.ok(result.log.includes(marker), marker);
        if (c.trace) {
          assert.ok(trace.length, "missing native font trace");
          assert.ok(trace.some((line) => line.includes('cs="TU/') && /\/b\/n\//.test(line)), "missing bold role trace");
          assert.ok(trace.some((line) => line.includes('cs="TU/') && /\/m\/n\//.test(line)), "missing regular role trace");
          if (c.reuse) {
            assert.ok(trace.some((line) => line.includes("reuse=font-cmd")), "missing font command reuse");
            assert.ok(trace.some((line) => line.includes("reuse=load-native")), "missing canonical reuse");
          }
        }
        const svg = await pdfToSvg(result.pdf);
        assert.equal(svg.rc, 0);
        assert.ok(svg.svg.includes("<path") && !svg.svg.includes("<text"));
        await writeFile(resolve(directory, "main.svg"), svg.svg);
      }
      passed = true;
      console.log(`PASS ${c.id}`);
    } catch (error) {
      failure = error.stack ?? String(error);
      console.error(`FAIL ${c.id}: ${failure}`);
    }
    const record = { id: c.id, passed, failure, trace, inspection,
      result: { ...result, pdf: result.pdf?.length ?? null, xdv: result.xdv?.length ?? null } };
    await writeFile(resolve(directory, "result.json"), JSON.stringify(record, null, 2) + "\n");
    summaries.push(record);
  }
  await writeFile(resolve(out, "summary.json"), JSON.stringify({ cases: summaries }, null, 2) + "\n");
  allPass = summaries.every((c) => c.passed);
} catch (error) { console.error(error); }
process.exit(allPass ? 0 : 1);
