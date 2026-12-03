import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
let inputs;

export async function pdfToSvg(pdf) {
  inputs ??= (async () => {
    execFileSync(process.env.TEXKIT_PYTHON ?? "python3",
      [resolve(root, "tests/xetex/test_core_inputs.py"), "--verify-engine-v2"]);
    const path = resolve(root, "src/engine-v2/pdftocairo.js");
    const source = await readFile(path, "utf8");
    const embedded = source.match(/wasmBinaryFile\s*=\s*["']data:application\/octet-stream;base64,([A-Za-z0-9+/=]+)["']/g);
    assert.equal(embedded?.length, 1, "expected one embedded converter WASM");
    const base64 = embedded[0].match(/base64,([A-Za-z0-9+/=]+)/)[1];
    return { factory: require(path), module: await WebAssembly.compile(Buffer.from(base64, "base64")) };
  })();
  const { factory, module } = await inputs;
  const mod = await factory({
    print: () => {}, printErr: () => {},
    // The Node loader treats the embedded data URI as a filesystem path.
    instantiateWasm(imports, receive) {
      const instance = new WebAssembly.Instance(module, imports);
      receive(instance, module);
      return instance.exports;
    },
  });
  mod.FS.writeFile("input.pdf", pdf);
  const saved = process.exitCode;
  let rc;
  try {
    rc = mod.callMain(["-svg", "input.pdf", "output.svg"]) ?? 0;
  } catch (error) {
    if (error.name !== "ExitStatus") throw error;
    rc = error.status;
  } finally {
    process.exitCode = saved;
  }
  const svg = rc === 0 ? mod.FS.readFile("output.svg", { encoding: "utf8" }) : "";
  return { rc, svg };
}
