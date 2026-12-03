import assert from "node:assert/strict";
import { readFile, lstat, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

function normalizeRecord(record) {
  const copy = structuredClone(record);
  if (copy.result) {
    delete copy.result.compileMs;
    delete copy.result.resetMs;
  }
  return copy;
}
function normalizeCaseRecord(record) {
  const copy = normalizeRecord(record);
  const patterns = [
    /^\/tmp\/dvipdfmx\.[A-Za-z0-9]{6}$/,
    /^\/tmp\/fc-cache\/[0-9a-f]{32}-le32d8\.cache-[0-9]+\.TMP-[A-Za-z0-9]{6}$/,
  ];
  let count = 0;
  for (const applet of ["xetex", "xdvipdfmx"]) {
    const paths = copy.result?.opened?.[applet];
    if (!Array.isArray(paths)) continue;
    copy.result.opened[applet] = paths.map(path => {
      if (typeof path !== "string" || !patterns.some(pattern => pattern.exec(path)?.[0] === path)) return path;
      count++;
      return path.slice(0, -6) + "<TEMP>";
    });
  }
  return {record: copy, count};
}
async function bytes(path, optional = false) {
  try {
    assert.ok((await lstat(path)).isFile(), `expected a regular file: ${path}`);
    return await readFile(path);
  } catch (error) {
    if (optional && error.code === "ENOENT") return null;
    throw error;
  }
}
export async function compareMatrices(a, b) {
  const summaries = await Promise.all([a, b].map(async dir => JSON.parse(await bytes(resolve(dir, "summary.json")))));
  const idSets = summaries.map(s => {
    assert.ok(Array.isArray(s.cases) && s.cases.length, "matrix case set is empty");
    const ids = s.cases.map(c => c.id);
    assert.equal(new Set(ids).size, ids.length, "duplicate matrix case id");
    for (const id of ids) assert.match(id, /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/);
    return ids;
  });
  assert.deepEqual([...idSets[0]].sort(), [...idSets[1]].sort(), "matrix case sets differ");
  const differences = [];
  const normalizedTemporaryPaths = {left: 0, right: 0};
  try {
    assert.deepEqual(summaries.map(s => ({...s, cases: s.cases.map(normalizeRecord)}))[0],
      summaries.map(s => ({...s, cases: s.cases.map(normalizeRecord)}))[1]);
  } catch { differences.push("summary.json"); }
  for (const id of idSets[0]) {
    const names = await Promise.all([a, b].map(dir => readdir(resolve(dir, id))));
    try { assert.deepEqual(names[0].sort(), names[1].sort()); }
    catch { differences.push(`${id}/file-set`); }
    const records = await Promise.all([a, b].map(async dir => JSON.parse(await bytes(resolve(dir, id, "result.json")))));
    assert.ok(records.every(record => record.id === id), "case record identity differs");
    const normalized = records.map(normalizeCaseRecord);
    normalizedTemporaryPaths.left += normalized[0].count;
    normalizedTemporaryPaths.right += normalized[1].count;
    try { assert.deepEqual(normalized[0].record, normalized[1].record); }
    catch { differences.push(`${id}/result.json`); }
    for (const name of ["main.tex", "main.log", "xdvipdfmx.stderr", "main.pdf", "main.svg", "inspection.json"]) {
      const rendered = ["main.pdf", "main.svg", "inspection.json"].includes(name);
      const data = await Promise.all([a, b].map((dir, index) =>
        bytes(resolve(dir, id, name), rendered && records[index].result.status !== "ok")));
      if (data[0] === null ? data[1] !== null : data[1] === null || !data[0].equals(data[1]))
        differences.push(`${id}/${name}`);
    }
  }
  return {count: idSets[0].length, differences, normalizedTemporaryPaths};
}
async function main() {
  assert.equal(process.argv.length, 4, "usage: compare-matrix.mjs <directory-a> <directory-b>");
  const result = await compareMatrices(resolve(process.argv[2]), resolve(process.argv[3]));
  console.log(`NORMALIZED temporary paths: left=${result.normalizedTemporaryPaths.left} right=${result.normalizedTemporaryPaths.right}`);
  if (result.differences.length) {
    for (const path of result.differences) console.error(`DIFFERENT ${path}`);
    process.exitCode = 1;
  } else console.log(`IDENTICAL ${result.count} cases`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch(error => {console.error(error.message); process.exitCode = 1;});
