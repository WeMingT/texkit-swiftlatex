# XeTeX worker protocol

The worker processes requests in order. Initialize it with the compiled
WebAssembly module and verified, decompressed assets before compiling.
File payloads are `ArrayBuffer` values; callers may transfer them.

Send `{type: "init", module, fmt, core, delta, fontPacks}`:

- `module`: a `WebAssembly.Module` compiled from `xetex.wasm`.
- `fmt`: the decompressed `xelatex.fmt.gz` as an `ArrayBuffer`.
- `core`: an array of `[name, bytes]` pairs from ordinary members of the
  core `texfiles.tar.gz`, with the leading `./` removed.
- `delta`: the same member representation for `texfiles-xetex.tar.gz`.
- `fontPacks`: an array of `{language, files}`. Each package contains its
  Regular and Bold OTF files and `LICENSE`. Languages are `zh-Hans`,
  `zh-Hant`, `ja`, and `ko`.

The current add-on requires the engine-v2 core fingerprint
`c02bd902278033b5b4f976f4845bf2eaa9b45351e4541cd1c507d9508cffbad6`,
with 1,416 ordinary core members. Verify the core manifest and asset bytes
against `toolchain.lock.json` before constructing the request. The current
path table gives every core member a unique destination, with no omitted
members or delta overrides; its PDF font map comes directly from the core.

Transferring an `ArrayBuffer` detaches it in the sender. Every new worker
initialization must receive fresh decompressed file buffers, or independent
copies made before transfer. Reusing transferred core, delta, format or font
buffers is invalid. The compiled `WebAssembly.Module` is reusable. Request
and reply message fields are unchanged.

The reply is `{type: "ready"}` or `{type: "init-error", message}`. An
initialization failure is terminal; terminate that worker. Empty or unsafe
paths, duplicate members, missing core mappings, and overlapping core and
delta destinations fail initialization. No path may contain `..`, begin
with `/`, or use backslashes. Delta members must be within `texmf-dist/`
or be the exact `texkit/core-paths.tsv` member.

The mapping has one LF-terminated `<core-name>\t<relative-path>` row per
core member. A destination of `-` omits that core file. Other core and delta
files mount under `/texlive/texmf-dist/`. Files outside these assets are
unavailable.

Send `{type: "addFontPack", language, files}` to install another package.
The reply is `{type: "font-pack-added", language}` or
`{type: "font-pack-error", language, message}`. Unknown languages,
duplicate installation, and an incorrect member set fail without changing
previously installed packages.

Send `{type: "compile", id, source, languages, env}`. `source` is the full
TeX document. `languages` is a nonempty array of installed languages.
`env` has exactly `TEXKIT_FONT_FALLBACK` and `TEXKIT_FONT_FALLBACK_BOLD`.
Both values are `null` to disable fallback, or both name existing OTF files
as `/texkit-fonts/<language>/<filename>` in this request's languages.
Mixed null and filename values are invalid. Null values unset the C
environment variables in both applets.

The reply is `{type: "result", id, status, log, pdf, metrics, reason?}`:

- `status` is `ok`, `tex-error`, `no-output`, or `engine-error`.
- Only `ok` carries a nonempty, transferable PDF `ArrayBuffer`; other
  results carry `pdf: null`.
- `reason` appears only on `engine-error`: `not-ready`, `invalid-request`,
  `memory`, or `exception`.
- `metrics` is `null` when validation prevents engine execution. Otherwise
  it contains `peakMemoryBytes`, `resetMs`, `streamCounts`, and
  `stackResets`. Memory is measured in bytes, time in milliseconds.
- Each stream sample is `{applet, before, afterCleanup}`. Each completed
  reusable-instance reset records `{applet, initial, current}` stack
  pointers. A crashed instance is discarded instead of reset.

The worker runs XeLaTeX with shell escape disabled, then xdvipdfmx. A TeX
error or a missing-glyph line outside `nullfont` prevents PDF conversion.
Successful TeX execution without XDV and with `No pages of output.` returns
`no-output`. Other missing output or failed conversion returns
`engine-error`. Memory exceptions return `reason: "memory"`.

The log preserves `main.log` (or XeTeX stdout if absent) and appends:

```text
texkit-worker-notes: begin
texkit-font-fallback: ...
xetex: ...
xdvipdfmx: ...
texkit-worker: ...
texkit-worker-notes: end
```

Fallback stderr lines retain their prefix. Other stderr and exception
lines receive the displayed prefixes, so the appended section introduces
no TeX error lines beginning with `!`.

Validation failures carry the same section with one `texkit-worker: ` line
containing the reason. Unhandled request exceptions put their message on
that line. The section is present even when the engine does not run.

Only the requested languages' fonts mount during an applet. Cleanup closes
remaining streams, unmounts fonts, clears work and font-cache directories,
restores the initialization memory snapshot below the previous heap
high-water mark, and restores the wasm stack pointer. Each applet receives
a fresh C environment. OOM and other crashes discard the instance; the
next valid request rebuilds it from the same assets. `resetMs` includes
instance initialization, mounting, and cleanup, including initialization
performed before the first compilation.
