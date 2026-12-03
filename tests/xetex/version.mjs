import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);

async function version(applet) {
  const stdout = [];
  const stderr = [];
  const factory = require(resolve(root, "build/xetex/xetex.js"));
  const module = await factory({
    wasmBinary: await readFile(resolve(root, "build/xetex/xetex.wasm")),
    thisProgram: "/texkit/xetex",
    noInitialRun: true,
    print: (line) => stdout.push(line),
    printErr: (line) => stderr.push(line),
  });
  // kpathsea resolves argv[0] before processing converter version options.
  module.FS.mkdirTree("/texkit");
  module.FS.writeFile("/texkit/xetex", new Uint8Array());
  const saved = process.exitCode;
  try {
    const rc = module.callMain([applet, "--version"]);
    assert.equal(rc ?? 0, 0, `${applet}: ${stdout.join("\n")}\n${stderr.join("\n")}`);
  } catch (error) {
    if (error.name !== "ExitStatus" || error.status !== 0) throw error;
  } finally {
    process.exitCode = saved;
  }
  return { stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

let allPass = false;
try {
  const xetex = await version("xetex");
  const first = (output) => output.split(/\r?\n/)[0];
  console.log("XeTeX wasm: " + first(xetex.stdout));
  assert.equal(first(xetex.stdout), "XeTeX 3.141592653-2.6-0.999997 (TeX Live 2025)");
  const dvipdfmx = await version("xdvipdfmx");
  console.log("xdvipdfmx wasm: " + first(dvipdfmx.stdout));
  const date = (output) => output.match(/Version (\d{8})/)?.[1];
  assert.equal(date(dvipdfmx.stdout), "20250410");
  allPass = true;
  console.log("PASS");
} catch (error) {
  console.error(error);
}
process.exit(allPass ? 0 : 1);
