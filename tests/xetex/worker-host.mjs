import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { Worker } from "node:worker_threads";
import { gunzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_DATE_EPOCH, createCompileClock, wrapWasmClockImports } from "./runtime.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const LANGUAGES = ["zh-Hans", "zh-Hant", "ja", "ko"];
const stems = { "zh-Hans": "NotoSansCJKsc", "zh-Hant": "NotoSansCJKtc", ja: "NotoSansCJKjp", ko: "NotoSansCJKkr" };

export function startWorker(path) {
  assert.ok(existsSync(path), `worker asset not found: ${path}`);
  // Fix the young generation so V8's adaptive new-space growth stays out of RSS samples.
  const worker = new Worker(`
    const { parentPort, workerData } = require("node:worker_threads");
    const SOURCE_DATE_EPOCH = ${JSON.stringify(SOURCE_DATE_EPOCH)};
    const createCompileClock = ${createCompileClock.toString()};
    const wrapWasmClockImports = ${wrapWasmClockImports.toString()};
    let clock = null, mainKey;
    const NativeInstance = WebAssembly.Instance;
    WebAssembly.Instance = class extends NativeInstance {
      constructor(module, imports) {
        if (!wrapWasmClockImports(imports, () => clock)) throw new Error("missing wasm wall clock import");
        super(module, imports);
        const exports = this.exports;
        const memory = Object.values(exports).find(value => value instanceof WebAssembly.Memory);
        if (!memory || typeof exports[mainKey] !== "function") throw new Error("missing wasm applet entry");
        const wrapped = {...exports};
        wrapped[mainKey] = (argc, argv) => {
          if (argc >= 2) {
            const pointer = new Uint32Array(memory.buffer)[argv / 4 + 1];
            const bytes = new Uint8Array(memory.buffer);
            let end = pointer;
            while (end < bytes.length && bytes[end]) end++;
            if (new TextDecoder().decode(bytes.subarray(pointer, end)) === "xelatex") clock = createCompileClock();
          }
          return exports[mainKey](argc, argv);
        };
        return new Proxy(this, {get(target, key) {
          return key === "exports" ? wrapped : Reflect.get(target, key, target);
        }});
      }
    };
    globalThis.self = globalThis;
    globalThis.postMessage = (message, transfer) => {
      if (message.type === "result") clock = null;
      parentPort.postMessage(message, transfer);
    };
    const factory = require(workerData);
    mainKey = factory.toString().match(/_main\\s*=\\s*(?:Module\\["_main"\\]\\s*=\\s*)?wasmExports\\["([^"]+)"\\]/)?.[1];
    if (!mainKey) throw new Error("missing wasm applet export name");
    parentPort.on("message", (data) => {
      if (data.type === "__collect") {
        if (typeof global.gc !== "function") throw new Error("worker GC is unavailable");
        global.gc();
        parentPort.postMessage({ type: "__collected", rss: process.memoryUsage().rss });
      } else self.onmessage({ data });
    });
  `, { eval: true, workerData: path, resourceLimits: { maxYoungGenerationSizeMb: 8 } });
  const inbox = [], waiters = [];
  let failure = null, terminating = false;
  function fail(error) {
    failure = error;
    for (const waiter of waiters.splice(0)) { clearTimeout(waiter.timer); waiter.reject(error); }
  }
  worker.on("error", fail);
  worker.on("exit", code => { if (!terminating) fail(new Error(`worker exited: ${code}`)); });
  worker.on("message", message => {
    const index = waiters.findIndex(waiter => waiter.type === message.type);
    if (index < 0) inbox.push(message);
    else { const waiter = waiters.splice(index, 1)[0]; clearTimeout(waiter.timer); waiter.resolve(message); }
  });
  const host = {
    post(message, transfer) { if (failure) throw failure; worker.postMessage(message, transfer); },
    next(type) {
      if (failure) return Promise.reject(failure);
      const index = inbox.findIndex(message => message.type === type);
      if (index >= 0) return Promise.resolve(inbox.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const waiter = { type, resolve, reject };
        waiter.timer = setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          reject(new Error(`worker response timeout: ${type}`));
        }, 60000);
        waiters.push(waiter);
      });
    },
    async collect() {
      assert.equal(typeof global.gc, "function", "host GC is unavailable");
      global.gc(); host.post({ type: "__collect" });
      return host.next("__collected");
    },
    async terminate() { terminating = true; await worker.terminate(); fail(new Error("worker terminated")); },
  };
  return host;
}

function arrayBuffer(bytes) { return Uint8Array.from(bytes).buffer; }

export function tarFiles(compressed) {
  const bytes = gunzipSync(compressed), files = [];
  for (let at = 0; at + 512 <= bytes.length;) {
    const header = bytes.subarray(at, at + 512);
    if (header.every(byte => byte === 0)) break;
    const field = (start, size) => header.subarray(start, start + size).toString("utf8").split("\0")[0];
    let name = field(0, 100), prefix = field(345, 155);
    if (prefix) name = prefix + "/" + name;
    if (name.startsWith("./")) name = name.slice(2);
    const sizeText = field(124, 12).trim();
    assert.match(sizeText, /^[0-7]+$/);
    const size = parseInt(sizeText, 8);
    assert.ok(at + 512 + size <= bytes.length, "truncated tar member");
    const type = header[156];
    if (type === 0 || type === 48) files.push([name, arrayBuffer(bytes.subarray(at + 512, at + 512 + size))]);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

export async function loadWorkerInputs() {
  execFileSync(process.env.TEXKIT_PYTHON ?? "python3",
    [resolve(root, "tests/xetex/test_core_inputs.py"), "--verify-engine-v2"]);
  const output = resolve(root, "build/cjk");
  const [wasm, fmt, core, delta, ...fonts] = await Promise.all([
    readFile(resolve(output, "xetex.wasm")), readFile(resolve(output, "xelatex.fmt.gz")),
    readFile(resolve(root, "src/engine-v2/texfiles.tar.gz")),
    readFile(resolve(output, "texfiles-xetex.tar.gz")),
    ...LANGUAGES.map(language => readFile(resolve(output, `fonts-${language.toLowerCase()}.tar.gz`))),
  ]);
  return { type: "init", module: await WebAssembly.compile(wasm), fmt: arrayBuffer(gunzipSync(fmt)),
    core: tarFiles(core), delta: tarFiles(delta),
    fontPacks: LANGUAGES.map((language, index) => ({ language, files: tarFiles(fonts[index]) })) };
}

export function caseEnvironment(c) {
  return { TEXKIT_FONT_FALLBACK: `/texkit-fonts/${c.main}/${stems[c.main]}-Regular.otf`,
    TEXKIT_FONT_FALLBACK_BOLD: `/texkit-fonts/${c.main}/${stems[c.main]}-Bold.otf`, ...c.env };
}
