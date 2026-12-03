/* XeTeX worker protocol and reusable-instance lifecycle. */
(() => {
  "use strict";
  const STEMS = { "zh-Hans": "NotoSansCJKsc", "zh-Hant": "NotoSansCJKtc", ja: "NotoSansCJKjp", ko: "NotoSansCJKkr" };
  const ENV_KEYS = ["TEXKIT_FONT_FALLBACK", "TEXKIT_FONT_FALLBACK_BOLD"];
  const BASE_ENV = { HOME: "/tmp", TEXMFDIST: "/texlive/texmf-dist", TEXMFCNF: "/texkit:/texlive/texmf-dist/web2c",
    TEXMFVAR: "/tmp/texmf-var", FONTCONFIG_FILE: "/texkit/fonts.conf", FONTCONFIG_PATH: "/texkit",
    SOURCE_DATE_EPOCH: "1735689600", FORCE_SOURCE_DATE: "1" };
  const TEMPORARY = ["/work", "/texkit-fonts", "/tmp/fc-cache", "/tmp/texmf-var", "/tmp/texmf-config"];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const encoder = new TextEncoder();
  const factoryText = xetex.toString();
  const stackCurrentKey = factoryText.match(/_emscripten_stack_get_current\s*=\s*wasmExports\["([^"]+)"\]/)?.[1];
  const stackRestoreKey = factoryText.match(/__emscripten_stack_restore\s*=\s*wasmExports\["([^"]+)"\]/)?.[1];
  let configuration, state, ready = false, failed = false;
  const packs = new Map();
  function requireValue(condition, message) { if (!condition) throw new Error(message); }
  function safePath(path) {
    requireValue(typeof path === "string" && path.length && !path.startsWith("/") && !path.includes("..")
      && !/[\\\x00-\x1f\x7f]/.test(path) && path.split("/").every(part => part && part !== "."), "invalid member path");
    return path;
  }
  function members(entries) {
    requireValue(Array.isArray(entries), "file members must be an array");
    const result = new Map();
    for (const entry of entries) {
      requireValue(Array.isArray(entry) && entry.length === 2, "invalid file member");
      const [name, bytes] = entry; safePath(name);
      requireValue(!result.has(name) && bytes instanceof ArrayBuffer, "duplicate or invalid file member");
      result.set(name, new Uint8Array(bytes));
    }
    return result;
  }
  function fontPack(language, entries) {
    requireValue(Object.hasOwn(STEMS, language), "unknown font language");
    const files = members(entries);
    const expected = ["LICENSE", `${STEMS[language]}-Regular.otf`, `${STEMS[language]}-Bold.otf`];
    requireValue(files.size === 3 && expected.every(name => files.has(name)), "font package must contain its two fonts and LICENSE");
    return files;
  }
  function validateInit(message) {
    requireValue(message.module instanceof WebAssembly.Module && message.fmt instanceof ArrayBuffer && message.fmt.byteLength > 0, "invalid engine or format");
    requireValue(stackCurrentKey && stackRestoreKey, "missing existing wasm stack exports");
    const core = members(message.core), delta = members(message.delta), files = new Map();
    requireValue(core.size > 0 && delta.has("texkit/core-paths.tsv"), "missing core mapping");
    for (const name of core.keys()) requireValue(!name.includes("/"), "core member must be a basename");
    const mappingText = decoder.decode(delta.get("texkit/core-paths.tsv"));
    requireValue(mappingText.endsWith("\n") && !mappingText.includes("\r"), "invalid mapping line endings");
    const names = new Set();
    for (const line of mappingText.slice(0, -1).split("\n")) {
      const fields = line.split("\t");
      requireValue(fields.length === 2 && core.has(fields[0]) && !names.has(fields[0]), "core mapping does not match core members");
      names.add(fields[0]);
      if (fields[1] === "-") continue;
      safePath(fields[1]);
      requireValue(!files.has(fields[1]), "duplicate core destination");
      files.set(fields[1], core.get(fields[0]));
    }
    requireValue(names.size === core.size, "incomplete core mapping");
    for (const [name, bytes] of delta) {
      if (name === "texkit/core-paths.tsv") continue;
      requireValue(name.startsWith("texmf-dist/"), "delta member is outside texmf-dist");
      const path = safePath(name.slice(11));
      requireValue(!files.has(path), "core and delta destinations overlap"); files.set(path, bytes);
    }
    requireValue(Array.isArray(message.fontPacks), "font packages must be an array");
    const installed = new Map();
    for (const pack of message.fontPacks) {
      requireValue(pack && !installed.has(pack.language), "duplicate font language");
      installed.set(pack.language, fontPack(pack.language, pack.files));
    }
    return { module: message.module, fmt: new Uint8Array(message.fmt), files, installed };
  }
  function write(fs, path, bytes) {
    fs.mkdirTree(path.slice(0, path.lastIndexOf("/")));
    fs.writeFile(path, bytes, { canOwn: true });
  }
  function clear(fs, path) {
    for (const name of fs.readdir(path)) {
      if (name === "." || name === "..") continue;
      const child = path + "/" + name;
      if (fs.isDir(fs.lstat(child).mode)) { clear(fs, child); fs.rmdir(child); }
      else fs.unlink(child);
    }
  }
  function setJsEnvironment(mod, values) {
    for (const [key, value] of Object.entries(values)) {
      if (value === null) delete mod.ENV[key]; else mod.ENV[key] = value;
    }
  }
  function setCEnvironment(current, values) {
    const { mod } = current;
    function string(value) {
      const bytes = encoder.encode(value + "\0"), pointer = mod._malloc(bytes.length);
      requireValue(pointer, "cannot allocate an environment string");
      new Uint8Array(current.memory.buffer).set(bytes, pointer); return pointer;
    }
    for (const [key, value] of Object.entries(values)) {
      const name = string(key); let data;
      try {
        const rc = value === null ? mod._unsetenv(name) : mod._setenv(name, data = string(String(value)), 1);
        requireValue(rc === 0, "cannot set C environment");
      } finally { if (data) mod._free(data); mod._free(name); }
    }
  }
  async function instantiate() {
    const start = performance.now();
    const current = { stdout: [], stderr: [], mounted: [], streamCount: null, cleanupMs: 0 };
    current.mod = await xetex({ noInitialRun: true, thisProgram: "/texkit/xetex",
      preRun: mod => setJsEnvironment(mod, { ...BASE_ENV, TEXKIT_FONT_FALLBACK: null, TEXKIT_FONT_FALLBACK_BOLD: null }),
      print: line => current.stdout.push(line), printErr: line => current.stderr.push(line),
      instantiateWasm(imports, receive) {
        const instance = new WebAssembly.Instance(configuration.module, imports);
        current.memory = Object.values(instance.exports).find(value => value instanceof WebAssembly.Memory);
        current.stackCurrent = instance.exports[stackCurrentKey]; current.stackRestore = instance.exports[stackRestoreKey];
        requireValue(current.memory && typeof current.stackCurrent === "function" && typeof current.stackRestore === "function", "invalid wasm exports");
        receive(instance, configuration.module); return instance.exports;
      },
    });
    const fs = current.mod.FS;
    for (const path of ["/texlive/texmf-dist", "/texkit", ...TEMPORARY]) fs.mkdirTree(path);
    for (const [path, bytes] of configuration.files) write(fs, "/texlive/texmf-dist/" + path, bytes);
    write(fs, "/texkit/xetex", new Uint8Array());
    write(fs, "/texkit/texmf.cnf", encoder.encode(TEXKIT_TEXMF_CNF));
    write(fs, "/texkit/fonts.conf", encoder.encode(TEXKIT_FONTS_CONF));
    write(fs, "/texkit/xelatex.fmt", configuration.fmt); fs.chdir("/work");
    const highWater = current.mod._sbrk(0);
    current.snapshot = new Uint8Array(current.memory.buffer, 0, highWater).slice();
    current.snapshotStack = current.stackCurrent(); current.initialEnv = { ...current.mod.ENV };
    current.initializationMs = performance.now() - start;
    return current;
  }
  function restore(current) {
    const highWater = current.mod._sbrk(0), bytes = new Uint8Array(current.memory.buffer);
    requireValue(highWater >= current.snapshot.length && highWater <= bytes.length, "invalid heap high-water mark");
    bytes.fill(0, current.snapshot.length, highWater); bytes.set(current.snapshot);
    current.stackRestore(current.snapshotStack);
    const value = current.stackCurrent();
    requireValue(value === current.snapshotStack, "wasm stack pointer was not restored");
    return { initial: current.snapshotStack, current: value };
  }
  async function acquire(files, languages, env, metrics) {
    const start = performance.now();
    if (!state) state = await instantiate();
    else { metrics.resetMs += state.initializationMs; state.initializationMs = 0; }
    const current = state, fs = current.mod.FS;
    current.stdout = []; current.stderr = []; current.streamCount = null; current.cleanupMs = 0;
    for (const path of TEMPORARY) clear(fs, path);
    for (const key of Object.keys(current.mod.ENV)) delete current.mod.ENV[key];
    Object.assign(current.mod.ENV, current.initialEnv); setJsEnvironment(current.mod, env);
    setCEnvironment(current, { ...BASE_ENV, ...env });
    for (const [path, bytes] of files) write(fs, path, bytes);
    fs.chdir("/work");
    for (const language of languages) {
      const directory = "/texkit-fonts/" + language;
      fs.mkdirTree(directory); fs.mount(current.mod.MEMFS, {}, directory); current.mounted.push(directory);
      for (const [name, bytes] of packs.get(language)) if (name.endsWith(".otf")) write(fs, directory + "/" + name, bytes);
    }
    metrics.resetMs += performance.now() - start; current.initializationMs = 0;
    return current;
  }
  function execute(current, argv) {
    const { mod } = current, fs = mod.FS, previous = new Set(fs.streams.filter(Boolean));
    const applet = argv[0];
    let rc, failure;
    try { rc = mod.callMain(argv) ?? 0; }
    catch (error) { if (error.name === "ExitStatus") rc = error.status; else failure = error; }
    finally {
      try { mod._flush_streams(); } catch (error) { failure ??= error; }
      const start = performance.now();
      for (const stream of fs.streams.filter(Boolean)) if (!previous.has(stream)) fs.close(stream);
      current.cleanupMs = performance.now() - start;
      current.streamCount = { applet, before: previous.size, afterCleanup: fs.streams.filter(Boolean).length };
    }
    if (failure) throw failure;
    return rc;
  }
  function optional(fs, path, text) {
    return fs.analyzePath(path).exists ? fs.readFile(path, text ? { encoding: "utf8" } : {}) : null;
  }
  function workFiles(fs) {
    const files = new Map();
    function visit(directory) {
      for (const name of fs.readdir(directory)) {
        if (name === "." || name === "..") continue;
        const path = directory + "/" + name;
        if (fs.isDir(fs.stat(path).mode)) visit(path); else files.set(path, fs.readFile(path));
      }
    }
    visit("/work"); return files;
  }
  function validCompile(request) {
    if (typeof request.source !== "string" || !Array.isArray(request.languages) || !request.languages.length
        || new Set(request.languages).size !== request.languages.length || !request.languages.every(language => packs.has(language))) return false;
    if (!request.env || typeof request.env !== "object" || Object.keys(request.env).sort().join("|") !== ENV_KEYS.slice().sort().join("|")) return false;
    const values = ENV_KEYS.map(key => request.env[key]);
    if (values.every(value => value === null)) return true;
    return values.every(value => {
      if (typeof value !== "string") return false;
      return request.languages.some(language => [...packs.get(language).keys()].some(name =>
        name.endsWith(".otf") && value === `/texkit-fonts/${language}/${name}`));
    });
  }
  function immediate(id, reason, detail = reason) {
    const line = "texkit-worker: " + String(detail).replace(/[\r\n]+/g, " ");
    return { type: "result", id, status: "engine-error", reason,
      log: ["texkit-worker-notes: begin", line, "texkit-worker-notes: end"].join("\n"), pdf: null, metrics: null };
  }
  async function compile(request) {
    if (!ready || failed) return immediate(request.id, "not-ready");
    if (!validCompile(request)) return immediate(request.id, "invalid-request");
    const metrics = { peakMemoryBytes: 0, resetMs: 0, streamCounts: [], stackResets: [] };
    const result = { type: "result", id: request.id, status: "engine-error", reason: "exception", log: "", pdf: null, metrics };
    let pending, crashed = false, texLog = "", texStderr = [], converterStderr = [], exception;
    function release() {
      if (!pending) return;
      const current = pending; pending = null;
      metrics.peakMemoryBytes = Math.max(metrics.peakMemoryBytes, current.memory.buffer.byteLength);
      metrics.resetMs += current.cleanupMs;
      if (current.streamCount) metrics.streamCounts.push(current.streamCount);
      const start = performance.now();
      for (const directory of current.mounted) current.mod.FS.unmount(directory);
      current.mounted.length = 0;
      if (crashed) state = null;
      else {
        for (const path of TEMPORARY) clear(current.mod.FS, path);
        const restored = restore(current);
        metrics.stackResets.push({ applet: current.streamCount?.applet, ...restored });
      }
      metrics.resetMs += performance.now() - start;
    }
    try {
      const tex = pending = await acquire(new Map([["/work/main.tex", encoder.encode(request.source)]]), request.languages, request.env, metrics);
      let rc;
      try { rc = execute(tex, ["xelatex", "--fmt=/texkit/xelatex.fmt", "--progname=xelatex", "--no-pdf", "--interaction=nonstopmode", "--halt-on-error", "--no-shell-escape", "main.tex"]); }
      finally { texLog = optional(tex.mod.FS, "/work/main.log", true) ?? tex.stdout.join("\n"); texStderr = [...tex.stderr]; }
      if (rc !== 0) {
        if (/^!/m.test(texLog)) result.status = "tex-error"; else crashed = true;
        return result;
      }
      if (texLog.split("\n").some(line => line.startsWith("Missing character: There is no ") && !line.includes(" in font nullfont!"))) {
        result.status = "tex-error"; return result;
      }
      const xdv = optional(tex.mod.FS, "/work/main.xdv");
      if (!xdv && texLog.includes("No pages of output.")) { result.status = "no-output"; return result; }
      if (!xdv?.length) return result;
      const files = workFiles(tex.mod.FS); release();
      const converter = pending = await acquire(files, request.languages, request.env, metrics);
      try { rc = execute(converter, ["xdvipdfmx", "-o", "main.pdf", "main.xdv"]); }
      finally { converterStderr = [...converter.stderr]; }
      const pdf = optional(converter.mod.FS, "/work/main.pdf");
      if (rc === 0 && pdf?.length) { result.status = "ok"; result.pdf = Uint8Array.from(pdf).buffer; }
      else if (rc !== 0) crashed = true;
      return result;
    } catch (error) {
      crashed = true; exception = String(error.message ?? error);
      result.reason = /Cannot enlarge memory|out of memory|OOM/i.test(exception) ? "memory" : "exception";
      return result;
    } finally {
      try { release(); }
      catch (error) { crashed = true; state = null; exception = String(error.message ?? error); result.status = "engine-error"; result.reason = "exception"; result.pdf = null; }
      if (crashed) state = null;
      if (result.status !== "engine-error") delete result.reason;
      const lines = ["texkit-worker-notes: begin",
        ...texStderr.map(line => line.startsWith("texkit-font-fallback:") ? line : "xetex: " + line),
        ...converterStderr.map(line => "xdvipdfmx: " + line),
        ...(exception ? ["texkit-worker: " + exception] : []), "texkit-worker-notes: end"];
      result.log = texLog + "\n" + lines.join("\n");
    }
  }
  async function handle(message) {
    if (message?.type === "init") {
      try {
        requireValue(!ready && !failed, "worker was already initialized");
        configuration = validateInit(message); packs.clear();
        for (const [language, files] of configuration.installed) packs.set(language, files);
        state = await instantiate(); ready = true; postMessage({ type: "ready" });
      } catch (error) { failed = true; ready = false; state = null; postMessage({ type: "init-error", message: String(error.message ?? error) }); }
    } else if (message?.type === "addFontPack") {
      try {
        requireValue(ready && !failed, "worker is not ready"); requireValue(!packs.has(message.language), "font language is already installed");
        const files = fontPack(message.language, message.files); packs.set(message.language, files);
        postMessage({ type: "font-pack-added", language: message.language });
      } catch (error) { postMessage({ type: "font-pack-error", language: message.language, message: String(error.message ?? error) }); }
    } else {
      const result = message?.type === "compile" ? await compile(message) : immediate(message?.id, ready ? "invalid-request" : "not-ready");
      postMessage(result, result.pdf ? [result.pdf] : []);
    }
  }
  let queue = Promise.resolve();
  self.onmessage = ({ data }) => { queue = queue.then(() => handle(data)).catch(error => postMessage(immediate(data?.id, "exception", error.message ?? error))); };
})();
