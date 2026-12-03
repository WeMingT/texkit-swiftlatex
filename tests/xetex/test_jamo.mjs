import assert from "node:assert/strict";
import { checkJamoRun } from "./jamo.mjs";

const run = "\u1112\u1161\u11ab";
const node = String.raw`.\TU/NotoSansCJKKR(0)/m/n/10 ` + run;
const warning = String.raw`Overfull \hbox (26.8pt too wide) detected at line 12`
  + "\n" + String.raw`\TU/NotoSansCJKSC(0)/m/n/10 ` + "\u4e2d "
  + String.raw`\TU/NotoSansCJKKR(0)/m/n/10 ` + "\ud55c " + run + "\n\n";
const shipped = (nodes) => "Completed box being shipped out [1]\n"
  + String.raw`\hbox(8.4+0.78998)x30.0` + "\n" + nodes + "\n\n]";
const specialPrefix = String.raw`.\special{`;
const wrappedSpecial = specialPrefix + "x".repeat(79 - specialPrefix.length);
assert.equal(wrappedSpecial.length, 79);

const cases = [
  { name: "wrapped-special-line", log: shipped(wrappedSpecial + "\ncontinued payload}\n" + node),
    want: { ok: true, reason: "ok" } },
  { name: "accepts one Korean native run", log: shipped(node), want: { ok: true, reason: "ok" } },
  { name: "rejects Jamo split by glue despite an earlier warning", log: warning + shipped(
    String.raw`.\TU/NotoSansCJKKR(0)/m/n/10 ` + "\u1112\n"
    + String.raw`.\glue 1.0` + "\n"
    + String.raw`.\TU/NotoSansCJKKR(0)/m/n/10 ` + "\u1161\n"
    + String.raw`.\glue 1.0` + "\n"
    + String.raw`.\TU/NotoSansCJKKR(0)/m/n/10 ` + "\u11ab"),
    want: { ok: false, reason: "split" } },
  { name: "ignores an overfull warning without shipout", log: warning, want: { ok: false, reason: "no-shipout" } },
  { name: "rejects a Chinese font in the shipped run", log: shipped(node.replace("NotoSansCJKKR", "NotoSansCJKsc")),
    want: { ok: false, reason: "wrong-font" } },
  { name: "rejects another node containing any Jamo", log: shipped(node + "\n"
    + String.raw`.\TU/NotoSansCJKKR(0)/m/n/10 ` + "\u1161"), want: { ok: false, reason: "split" } },
  { name: "rejects duplicate runs on separate pages", log: shipped(node) + "\n" + shipped(node),
    want: { ok: false, reason: "split" } },
  { name: "ignores later text outside the box", log: shipped(node) + "\n" + warning,
    want: { ok: true, reason: "ok" } },
  { name: "rejects a font whose name only contains the expected name", log: shipped(node.replace("NotoSansCJKKR", "OtherNotoSansCJKKR")),
    want: { ok: false, reason: "wrong-font" } },
];

for (const { name, log, want } of cases) {
  assert.deepEqual(checkJamoRun(log), want, name);
  console.log(`PASS ${name}`);
}
