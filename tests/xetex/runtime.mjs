import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
export const MOUNTS = {
  texmf: "/texlive/texmf-dist", texkit: "/texkit", fonts: "/texkit-fonts",
  work: "/work", fcCache: "/tmp/fc-cache",
};
export const SOURCE_DATE_EPOCH = "1735689600";
export function createCompileClock(start = Number(SOURCE_DATE_EPOCH) * 1000) {
  if (!Number.isSafeInteger(start)) throw new Error("invalid compile clock origin");
  let ticks = 0;
  return {
    reset() { ticks = 0; },
    run(operation) {
      const original = Date.now;
      Date.now = () => start + ticks++;
      try { return operation(); }
      finally { Date.now = original; }
    },
  };
}

export function wrapWasmClockImports(imports, getClock) {
  let count = 0;
  for (const functions of Object.values(imports)) {
    for (const [key, original] of Object.entries(functions)) {
      if (typeof original !== "function" || !/\bDate\s*\.\s*now\s*\(|\b_emscripten_date_now\s*\(/.test(original.toString())) continue;
      functions[key] = (...args) => {
        const clock = getClock();
        return clock ? clock.run(() => original(...args)) : original(...args);
      };
      count++;
    }
  }
  return count;
}
export const FONT_FILES = {
  "zh-Hans": "NotoSansCJKsc", "zh-Hant": "NotoSansCJKtc", ja: "NotoSansCJKjp", ko: "NotoSansCJKkr",
};
let enginePromise;
const BASE_ENV = {
  HOME: "/tmp", TEXMFDIST: MOUNTS.texmf,
  TEXMFCNF: "/texkit:/texlive/texmf-dist/web2c", TEXMFVAR: "/tmp/texmf-var",
  FONTCONFIG_FILE: "/texkit/fonts.conf", FONTCONFIG_PATH: "/texkit",
  SOURCE_DATE_EPOCH, FORCE_SOURCE_DATE: "1",
};

export function loadEngine() {
  enginePromise ??= (async () => ({
    module: await WebAssembly.compile(await readFile(resolve(root, "build/xetex/xetex.wasm"))),
    factory: require(resolve(root, "build/xetex/xetex.js")),
    texmfConfig: await readFile(resolve(root, "config/xetex/texmf.cnf")),
    fontConfig: await readFile(resolve(root, "config/xetex/fonts.conf")),
  }))();
  return enginePromise;
}

function writeVirtualFile(fs, path, bytes) {
  path = posix.resolve(MOUNTS.work, path);
  fs.mkdirTree(posix.dirname(path));
  fs.writeFile(path, bytes, { canOwn: true });
}

function setEnvironment(mod, values) {
  for (const [key, value] of Object.entries(values)) {
    if (value === null) delete mod.ENV[key];
    else mod.ENV[key] = value;
  }
}

function setCEnvironment(state, values) {
  const { mod, memory } = state;
  const string = (value) => {
    const bytes = new TextEncoder().encode(value + "\0");
    const pointer = mod._malloc(bytes.length);
    assert.ok(pointer, "cannot allocate an environment string");
    new Uint8Array(memory.buffer).set(bytes, pointer);
    return pointer;
  };
  for (const [key, value] of Object.entries(values)) {
    const k = string(key);
    let v;
    try {
      const rc = value === null ? mod._unsetenv(k) : mod._setenv(k, v = string(String(value)), 1);
      assert.equal(rc, 0, `cannot set C environment: ${key}`);
    } finally { if (v) mod._free(v); mod._free(k); }
  }
}

function clearDirectory(fs, directory) {
  for (const name of fs.readdir(directory)) {
    if (name === "." || name === "..") continue;
    const path = posix.join(directory, name);
    if (fs.isDir(fs.lstat(path).mode)) { clearDirectory(fs, path); fs.rmdir(path); }
    else fs.unlink(path);
  }
}

function restoreMemory(state) {
  const start = performance.now();
  const highWater = state.mod._sbrk(0);
  assert.ok(highWater >= state.snapshot.length && highWater <= state.memory.buffer.byteLength);
  const bytes = new Uint8Array(state.memory.buffer);
  bytes.fill(0, state.snapshot.length, highWater);
  bytes.set(state.snapshot);
  state.stackRestore(state.snapshotStack);
  const current = state.stackGetCurrent();
  assert.equal(current, state.snapshotStack, "wasm stack pointer was not restored");
  state.stackReset = { initial: state.snapshotStack, current };
  return performance.now() - start;
}

async function instantiate(engine, provider, files = {}, env = {}, getClock) {
  const start = performance.now();
  // The loader names its existing exports even when the wasm names are minified.
  const loader = engine.factory.toString();
  const stackCurrentKey = loader.match(
    /_emscripten_stack_get_current\s*=\s*wasmExports\["([^"]+)"\]/)?.[1];
  const stackRestoreKey = loader.match(
    /__emscripten_stack_restore\s*=\s*wasmExports\["([^"]+)"\]/)?.[1];
  assert.ok(stackCurrentKey && stackRestoreKey, "missing existing wasm stack exports");
  const state = { stdout: [], stderr: [], opened: new Set(), mounts: [], memory: null, setupMs: 0 };
  state.mod = await engine.factory({
    noInitialRun: true,
    thisProgram: "/texkit/xetex",
    // Constructors can materialize libc's environment before callMain.
    preRun: (mod) => setEnvironment(mod, { ...BASE_ENV, ...env }),
    print: (line) => state.stdout.push(line),
    printErr: (line) => state.stderr.push(line),
    instantiateWasm(imports, receive) {
      if (getClock) assert.ok(wrapWasmClockImports(imports, getClock), "missing wasm wall clock import");
      const instance = new WebAssembly.Instance(engine.module, imports);
      state.memory = Object.values(instance.exports).find((value) => value instanceof WebAssembly.Memory);
      state.stackGetCurrent = instance.exports[stackCurrentKey];
      state.stackRestore = instance.exports[stackRestoreKey];
      assert.equal(typeof state.stackGetCurrent, "function");
      assert.equal(typeof state.stackRestore, "function");
      receive(instance, engine.module);
      return instance.exports;
    },
  });
  assert.ok(state.memory, "missing linear memory export");
  const { FS: fs } = state.mod;
  for (const directory of Object.values(MOUNTS)) fs.mkdirTree(directory);
  fs.mkdirTree("/tmp/texmf-var");
  fs.mkdirTree("/tmp/texmf-config");
  if (provider.kind === "nodefs") {
    fs.mount(state.mod.NODEFS, { root: provider.root }, MOUNTS.texmf);
    state.mounts.push(MOUNTS.texmf);
  } else {
    assert.equal(provider.kind, "memfs");
    for (const [path, bytes] of provider.files) {
      assert.ok(!path.startsWith("/") && !path.split("/").includes(".."), `invalid TEXMF path: ${path}`);
      writeVirtualFile(fs, posix.join(MOUNTS.texmf, path), bytes);
    }
  }
  fs.writeFile("/texkit/xetex", new Uint8Array());
  fs.writeFile("/texkit/texmf.cnf", engine.texmfConfig, { canOwn: true });
  fs.writeFile("/texkit/fonts.conf", engine.fontConfig, { canOwn: true });
  for (const [path, bytes] of Object.entries(files)) writeVirtualFile(fs, path, bytes);
  fs.chdir(MOUNTS.work);
  state.setupMs = performance.now() - start;
  return state;
}

function mountFonts(state, packs, languages) {
  const start = performance.now();
  for (const language of languages) {
    assert.ok(FONT_FILES[language], `unknown language: ${language}`);
    const files = packs.get(language);
    assert.ok(files, `font pack not installed: ${language}`);
    const directory = posix.join(MOUNTS.fonts, language);
    state.mod.FS.mkdirTree(directory);
    state.mod.FS.mount(state.mod.MEMFS, {}, directory);
    state.mounts.push(directory);
    for (const [path, bytes] of files) {
      assert.ok(!path.startsWith("/") && !path.split("/").includes(".."), `invalid font path: ${path}`);
      writeVirtualFile(state.mod.FS, posix.join(directory, path), bytes);
    }
  }
  return performance.now() - start;
}

function activeStreams(fs) {
  return fs.streams.filter(Boolean);
}

function execute(state, argv, { env = {}, record = false } = {}) {
  const { mod } = state;
  const applet = argv[0];
  const fs = mod.FS;
  setEnvironment(mod, env);
  const previousStreams = new Set(activeStreams(fs));
  const open = fs.open;
  if (record) {
    fs.open = function (...args) {
      const stream = open.apply(this, args);
      if (fs.isFile(stream.node.mode)) state.opened.add(posix.resolve(fs.cwd(), stream.path));
      return stream;
    };
  }
  const saved = process.exitCode;
  let rc = null;
  let failure;
  const start = performance.now();
  let cleanupMs;
  try {
    rc = mod.callMain(argv) ?? 0;
  } catch (error) {
    if (error.name === "ExitStatus") rc = error.status;
    else failure = error;
  } finally {
    try {
      mod._flush_streams();
    } catch (error) {
      failure ??= error;
    }
    state.callMs = performance.now() - start;
    state.peakMemoryBytes = state.memory.buffer.byteLength;
    const cleanupStart = performance.now();
    try {
      for (const stream of activeStreams(fs)) {
        if (!previousStreams.has(stream)) fs.close(stream);
      }
    } finally {
      fs.open = open;
      process.exitCode = saved;
      cleanupMs = performance.now() - cleanupStart;
      state.streamCount = { applet, before: previousStreams.size, afterCleanup: activeStreams(fs).length };
      state.cleanupMs = cleanupMs;
    }
  }
  state.stdoutText = state.stdout.join("\n");
  state.stderrText = state.stderr.join("\n");
  if (failure) throw failure;
  return rc;
}

function dispose(state) {
  if (!state) return 0;
  const start = performance.now();
  for (const directory of state.mounts.reverse()) state.mod.FS.unmount(directory);
  state.mounts.length = 0;
  return performance.now() - start;
}

function readOptional(fs, path, encoding) {
  if (!fs.analyzePath(path).exists) return null;
  return fs.readFile(path, encoding ? { encoding } : {});
}

function workFiles(fs) {
  const files = {};
  const visit = (directory) => {
    for (const name of fs.readdir(directory)) {
      if (name === "." || name === "..") continue;
      const path = posix.join(directory, name);
      const mode = fs.stat(path).mode;
      if (fs.isDir(mode)) visit(path);
      else if (fs.isFile(mode)) files[path] = fs.readFile(path);
    }
  };
  visit(MOUNTS.work);
  return files;
}

export async function runApplet(engine, argv, opts) {
  let state;
  try {
    state = await instantiate(engine, opts.texmf, opts.files, opts.env);
    const rc = execute(state, argv, opts);
    return { rc, stdout: state.stdoutText, stderr: state.stderrText, fs: state.mod.FS };
  } finally {
    // The caller reads the mounted TEXMF and output files through the
    // returned filesystem. A fresh instance has no reusable C state.
    if (state) state.peakMemoryBytes = state.memory.buffer.byteLength;
  }
}

export async function loadFontPack(language) {
  assert.ok(FONT_FILES[language], `unknown language: ${language}`);
  const files = new Map();
  for (const weight of ["Regular", "Bold"]) {
    const name = `${FONT_FILES[language]}-${weight}.otf`;
    files.set(name, await readFile(resolve(root, "build/xetex/fonts", language, name)));
  }
  return files;
}

export function createSession(engine, opts) {
  assert.ok(["A", "B"].includes(opts.reset), "unknown reset strategy");
  const packs = new Map();
  let closed = false, running = false, reusable = null;
  let compileClock = null;

  async function acquire(files, env) {
    if (opts.reset === "B") return instantiate(engine, opts.texmf, files, env, () => compileClock);
    const start = performance.now();
    if (!reusable) {
      reusable = await instantiate(engine, opts.texmf, { "/texkit/xelatex.fmt": opts.fmt }, {}, () => compileClock);
      const highWater = reusable.mod._sbrk(0);
      reusable.snapshot = new Uint8Array(reusable.memory.buffer, 0, highWater).slice();
      reusable.snapshotStack = reusable.stackGetCurrent();
      reusable.initialEnv = { ...reusable.mod.ENV };
    }
    const state = reusable, fs = state.mod.FS;
    state.stdout = []; state.stderr = []; state.opened = new Set();
    state.streamCount = null; state.cleanupMs = 0;
    for (const directory of [MOUNTS.work, MOUNTS.fonts, MOUNTS.fcCache,
      "/tmp/texmf-var", "/tmp/texmf-config"]) clearDirectory(fs, directory);
    for (const key of Object.keys(state.mod.ENV)) delete state.mod.ENV[key];
    Object.assign(state.mod.ENV, state.initialEnv);
    for (const [path, bytes] of Object.entries(files)) writeVirtualFile(fs, path, bytes);
    fs.chdir(MOUNTS.work);
    setCEnvironment(state, { ...BASE_ENV, ...env });
    state.setupMs = performance.now() - start;
    return state;
  }

  return {
    addFontPack(language, files) {
      assert.ok(!closed && !running);
      assert.ok(FONT_FILES[language]);
      packs.set(language, files);
    },
    async compile(request) {
      assert.ok(!closed && !running, "session is closed or busy");
      assert.ok(FONT_FILES[request.main], "unknown main language");
      running = true;
      const start = performance.now();
      const result = {
        status: "engine-error", texRc: null, dvipdfmxRc: null, log: "", dvipdfmxStderr: "",
        fallbackLines: [], missingGlyphs: [], pdf: null, xdv: null, peakMemoryBytes: 0,
        resetMs: 0, compileMs: 0, opened: { xetex: [], xdvipdfmx: [] }, streamCounts: [],
        stackResets: [],
      };
      const env = {
        TEXKIT_FONT_FALLBACK: `${MOUNTS.fonts}/${request.main}/${FONT_FILES[request.main]}-Regular.otf`,
        TEXKIT_FONT_FALLBACK_BOLD: `${MOUNTS.fonts}/${request.main}/${FONT_FILES[request.main]}-Bold.otf`,
        ...request.env,
      };
      let pending = null, phase = "xetex", crashed = false;
      const release = () => {
        if (!pending) return;
        const state = pending;
        pending = null;
        result.peakMemoryBytes = Math.max(result.peakMemoryBytes, state.memory.buffer.byteLength);
        result.resetMs += state.cleanupMs ?? 0;
        if (state.streamCount) result.streamCounts.push({ ...state.streamCount });
        result.opened[phase] = [...state.opened].sort();
        if (opts.reset === "A" && !crashed) {
          const cleanupStart = performance.now();
          for (const directory of state.mounts.filter((p) => p.startsWith(MOUNTS.fonts + "/"))) {
            state.mod.FS.unmount(directory);
          }
          state.mounts = state.mounts.filter((p) => !p.startsWith(MOUNTS.fonts + "/"));
          for (const directory of [MOUNTS.work, MOUNTS.fonts, MOUNTS.fcCache,
            "/tmp/texmf-var", "/tmp/texmf-config"]) clearDirectory(state.mod.FS, directory);
          result.resetMs += performance.now() - cleanupStart + restoreMemory(state);
          result.stackResets.push({ applet: state.streamCount?.applet ?? phase, ...state.stackReset });
        }
        else {
          result.resetMs += dispose(state);
          if (state === reusable) reusable = null;
        }
      };
      try {
        const tex = pending = await acquire({
          "/texkit/xelatex.fmt": opts.fmt,
          "/work/main.tex": new TextEncoder().encode(request.source), ...request.files,
        }, env);
        result.resetMs += tex.setupMs + mountFonts(tex, packs, request.languages);
        const argv = ["xelatex", "--fmt=/texkit/xelatex.fmt", "--progname=xelatex", "--no-pdf",
          "--interaction=nonstopmode", "--halt-on-error", "--no-shell-escape"];
        if (request.record) argv.push("--recorder");
        argv.push("main.tex");
        compileClock = createCompileClock();
        try { result.texRc = execute(tex, argv, { env, record: request.record }); }
        finally {
          result.log = readOptional(tex.mod.FS, "/work/main.log", "utf8") ?? tex.stdout.join("\n");
          result.log += "\n" + tex.stderr.join("\n");
          result.missingGlyphs = result.log.split("\n").filter((line) =>
            line.startsWith("Missing character: There is no ") && !line.includes(" in font nullfont!"));
        }
        const xdv = readOptional(tex.mod.FS, "/work/main.xdv");
        result.xdv = xdv?.length ? xdv : null;
        if (result.texRc !== 0) {
          if (/^!/m.test(result.log)) result.status = "tex-error";
          else crashed = true;
          return result;
        }
        if (result.missingGlyphs.length) { result.status = "tex-error"; return result; }
        if (!xdv && result.log.includes("No pages of output.")) { result.status = "no-output"; return result; }
        if (!xdv?.length) return result;
        const files = workFiles(tex.mod.FS);
        release();
        phase = "xdvipdfmx";
        const converter = pending = await acquire(files, env);
        result.resetMs += converter.setupMs + mountFonts(converter, packs, request.languages);
        try { result.dvipdfmxRc = execute(converter, ["xdvipdfmx", "-o", "main.pdf", "main.xdv"], { env, record: request.record }); }
        finally { result.dvipdfmxStderr = converter.stderr.join("\n"); }
        const pdf = readOptional(converter.mod.FS, "/work/main.pdf");
        if (result.dvipdfmxRc === 0 && pdf?.length) { result.status = "ok"; result.pdf = pdf; }
        else if (result.dvipdfmxRc !== 0) crashed = true;
        return result;
      } catch (error) {
        crashed = true;
        result.log += `\nEngine exception: ${error.stack ?? error}`;
        return result;
      } finally {
        try { release(); }
        finally {
          result.fallbackLines = (result.log + "\n" + result.dvipdfmxStderr).split("\n")
            .filter((line) => line.startsWith("texkit-font-fallback:"));
          result.compileMs = performance.now() - start;
          compileClock = null;
          running = false;
        }
      }
    },
    close() {
      assert.ok(!running, "cannot close a running session");
      closed = true;
      if (reusable) dispose(reusable);
      reusable = null;
      packs.clear();
    },
  };
}
