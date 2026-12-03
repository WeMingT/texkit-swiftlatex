import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const prefix = "/texlive/texmf-dist/";

export function checkDelivery(summary, { core, delta }) {
  assert.equal(summary.engine, "session", "delivery check requires a session summary");
  assert.ok(Array.isArray(summary.cases) && summary.cases.length, "empty session summary");
  assert.equal(new Set(summary.cases.map(c => c.id)).size, summary.cases.length, "duplicate delivery case id");
  const outside = [];
  for (const c of summary.cases) {
    assert.equal(c.passed, true, "failed delivery case: " + c.id);
    const opened = c.result?.opened;
    assert.ok(opened && typeof opened === "object" && !Array.isArray(opened) && Object.keys(opened).length, "missing access record: " + c.id);
    for (const paths of Object.values(opened)) assert.ok(Array.isArray(paths) && paths.every(path => typeof path === "string"), "invalid opened paths: " + c.id);
    if (!["ok", "limitation"].includes(c.expectationStatus)) continue;
    for (const path of Object.values(opened).flat()) {
      if (!path.startsWith(prefix)) continue;
      const member = path.slice(prefix.length);
      if (member !== "ls-R" && !core.has(member) && !delta.has(member)) outside.push(c.id + ": " + member);
    }
  }
  assert.equal(outside.length, 0, "paths outside the delivery closure:\n" + outside.join("\n"));
}

async function main() {
  assert.equal(process.argv.length, 3, "usage: delivery-check.mjs <matrix-out>");
  const out = resolve(process.argv[2]), summary = JSON.parse(await readFile(resolve(out, "summary.json"), "utf8"));
  const delta = new Set((await readFile(resolve(root, "closure/xetex-closure-list.txt"), "utf8")).trim().split("\n"));
  const core = new Set((await readFile(resolve(root, "closure/xetex-core-paths.tsv"), "utf8")).trim().split("\n")
    .map(line => line.split("\t")[1]).filter(path => path && path !== "-"));
  checkDelivery(summary, { core, delta });
  const scope = JSON.parse(await readFile(resolve(out, "raw-matrix.json"), "utf8"));
  assert.equal(scope.schemaVersion, 1, "invalid fresh matrix scope");
  assert.equal(scope.complete, true, "incomplete matrix production");
  assert.equal(scope.engine, "session", "fresh matrix scope is not a session");
  assert.equal(scope.reset, summary.reset, "fresh matrix reset differs");
  assert.deepEqual(scope.cases.map(c => c.id), summary.cases.map(c => c.id), "fresh matrix identities differ");
  for (let i = 0; i < summary.cases.length; i++) {
    const c = summary.cases[i], path = resolve(out, c.id);
    assert.match(c.id, /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/);
    assert.deepEqual(JSON.parse(await readFile(resolve(path, "result.json"), "utf8")), c, "stale summary record: " + c.id);
    const source = await readFile(resolve(path, "main.tex"));
    assert.deepEqual(source, Buffer.from(scope.cases[i].source, "utf8"), "stale matrix source: " + c.id);
    assert.equal(createHash("sha256").update(source).digest("hex"), c.documentSha256, "stale document hash: " + c.id);
  }
  console.log(`PASS delivery closure: ${summary.cases.length} cases`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  main().catch(error => { console.error(error); process.exit(1); });
