import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CASES } from "./cases.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const languages = ["zh-Hans", "zh-Hant", "ja", "ko"];
const regression = "defaults-familydefault-tt-missing";

export function caseCategories(c) {
  const source = [c.raw ?? c.body ?? "", ...(c.blockPreamble ?? [])].join("\n");
  const result = c.languages.filter(language => languages.includes(language)).map(language => "lang:" + language);
  if (/\bctex(?:art|book|rep)?\b|\\ctex[A-Za-z]*/.test(source)) result.push("ctex");
  if (/\bxeCJK\b|\\setCJK[A-Za-z]*/.test(source)) result.push("xecjk");
  if (Array.isArray(c.expect.fallback)) result.push("fallback");
  if (c.core) result.push("core");
  if (source.includes("pgfplots")) result.push("pgfplots");
  if (c.id === "core-font-matrix-nfss.generated") result.push("nfss-matrix");
  result.push("status:" + c.expect.status);
  if (c.expect.status !== "ok") result.push("case:" + c.id);
  if (c.expect.firstError) result.push("first-error:" + c.expect.firstError);
  if (c.expect.warnings?.length) result.push("warnings");
  if (c.expect.workerFirstError) result.push("worker-variant");
  if (c.nativeReference) result.push("native-reference");
  if (c.expect.jamoContiguous !== undefined) result.push("jamo");
  return [...new Set(result)];
}

function identities(allCases, ids) {
  assert.ok(Array.isArray(ids) && ids.length, "empty case selection");
  assert.equal(new Set(ids).size, ids.length, "duplicate case id");
  const cases = new Map(allCases.map(c => [c.id, c]));
  assert.equal(cases.size, allCases.length, "duplicate corpus case id");
  for (const id of ids) assert.ok(cases.has(id), "unknown case id: " + id);
  return cases;
}

export function expandMarkerControls(allCases, ids) {
  const cases = identities(allCases, ids), selected = new Set(ids), positions = new Map(allCases.map((c, i) => [c.id, i]));
  function include(id) {
    const control = cases.get(id).expect.markerSameAs?.caseId;
    if (control === undefined) return;
    assert.ok(cases.has(control) && positions.get(control) < positions.get(id), "missing or unordered marker control: " + control);
    selected.add(control);
    include(control);
  }
  for (const id of ids) include(id);
  return allCases.filter(c => selected.has(c.id)).map(c => c.id);
}

export const hasWorkerWarningPayload = c => Boolean(c.core && c.expect.warnings?.some(item =>
  item.reason && typeof item.pattern === "string" && item.pattern.startsWith("^warning:")));

export function checkSmokeSubset(allCases, ids) {
  const cases = identities(allCases, ids), selected = new Set(ids);
  for (const id of ids) {
    const control = cases.get(id).expect.markerSameAs?.caseId;
    if (control !== undefined) assert.ok(selected.has(control), "missing marker control: " + control);
  }
  assert.ok(selected.has(regression), "missing worker regression control: " + regression);
  assert.ok(ids.some(id => hasWorkerWarningPayload(cases.get(id))), "missing registered worker warning payload control");
  assert.ok(ids.some(id => cases.get(id).native && cases.get(id).nativeControlOnly && !cases.get(id).core), "missing native control");
  assert.ok(ids.some(id => cases.get(id).core), "missing native core control");
  const required = new Set(allCases.flatMap(caseCategories)), covered = new Set(ids.flatMap(id => caseCategories(cases.get(id))));
  const missing = [...required].filter(category => !covered.has(category)).sort();
  assert.equal(missing.length, 0, "missing smoke coverage: " + missing.join(", "));
}

export function suggestSmokeSubset(allCases) {
  const selected = new Set(allCases.filter(c => c.expect.status !== "ok").map(c => c.id));
  selected.add(regression);
  const control = allCases.find(c => c.native && c.nativeControlOnly && !c.core);
  assert.ok(control, "no native control in the corpus");
  selected.add(control.id);
  if (!allCases.some(c => selected.has(c.id) && hasWorkerWarningPayload(c))) {
    const warning = allCases.find(hasWorkerWarningPayload);
    assert.ok(warning, "no registered worker warning payload");
    selected.add(warning.id);
  }
  const required = new Set(allCases.flatMap(caseCategories));
  for (;;) {
    for (const id of expandMarkerControls(allCases, [...selected])) selected.add(id);
    const covered = new Set(allCases.filter(c => selected.has(c.id)).flatMap(caseCategories));
    const missing = new Set([...required].filter(category => !covered.has(category)));
    if (!missing.size) break;
    let best, score = 0;
    for (const c of allCases) {
      if (selected.has(c.id)) continue;
      const current = caseCategories(c).filter(category => missing.has(category)).length;
      if (current > score) { best = c; score = current; }
    }
    assert.ok(best && score, "cannot cover the declared smoke categories");
    selected.add(best.id);
  }
  const ids = allCases.filter(c => selected.has(c.id)).map(c => c.id);
  checkSmokeSubset(allCases, ids);
  return ids;
}

export async function readCaseFile(path) {
  const value = JSON.parse(await readFile(path, "utf8"));
  assert.equal(value?.schemaVersion, 1, "unsupported case selection schema");
  assert.ok(Array.isArray(value.cases) && value.cases.length, "empty or missing cases");
  for (const id of value.cases) assert.ok(typeof id === "string" && /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(id), "invalid case id");
  assert.equal(new Set(value.cases).size, value.cases.length, "duplicate case id");
  return value.cases;
}

export function selectNativeCases(allCases, ids) {
  const chosen = new Set(expandMarkerControls(allCases, ids));
  const result = allCases.filter(c => chosen.has(c.id) && (c.native || c.core));
  assert.ok(result.length, "empty native case intersection");
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  assert.ok(args.length === 1 && ["--check", "--suggest"].includes(args[0]), "usage: smoke-subset.mjs --check|--suggest");
  const { coreCorpusCases } = await import("./matrix.mjs");
  const allCases = [...CASES, ...await coreCorpusCases()];
  if (args[0] === "--suggest") console.log(JSON.stringify({ schemaVersion: 1, cases: suggestSmokeSubset(allCases) }, null, 2));
  else {
    const ids = await readCaseFile(resolve(root, "tests/xetex/smoke-cases.json"));
    checkSmokeSubset(allCases, ids);
    console.log(`PASS smoke subset: ${ids.length} cases`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  main().catch(error => { console.error(error); process.exit(1); });
