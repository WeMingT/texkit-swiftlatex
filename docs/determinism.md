# Determinism Gate — same-source double run (2026-08-31)

**Date:** 2026-08-31 (repo main)
**Result:** **PASS** — run A and run B are byte-identical for all four release assets.
**Total size:** 28,255,282 B (26.95 MiB) ≤ 35 MiB red line. [Correction 2026-09-01 (S1 gate review): this figure predates the closure baseline move below — it sums the pre-move 195-file tarball (1,796,461 B). With the table's post-move tarball (1,811,520 B) that round's assets total 28,270,341 B. Original figure kept; see the S1 section for the corrected comparison.]

## Protocol

Each run = full clean of all four build lines → rebuild → sha256 of the four assets.
Run B is an independent full clean rebuild (different wall-clock window).

| Line | Clean command | Build command | Asset |
| --- | --- | --- | --- |
| worker | `rm -rf build/worker build/swiftlatexpdftex.worker.js build/swiftlatexpdftex.node.worker.js` | `bash scripts/build-worker.sh` | `build/swiftlatexpdftex.worker.js` |
| fmt | `rm -rf build/fmt-out build/swiftlatexpdftex.fmt` | `bash scripts/build-fmt.sh` (self double-build + byte gate) | `build/swiftlatexpdftex.fmt` |
| closure | `rm -rf build/closure-staging build/texfiles.tar.gz` | `python3 scripts/materialize-closure.py && sh scripts/pack-closure.sh` | `build/texfiles.tar.gz` |
| poppler | `rm -rf build/stamps build/out build/{freetype,pixman,fontconfig,cairo,poppler,prefix}` | `bash scripts/build-pdftocairo.sh` | `build/out/pdftocairo.stripped.js` |

Parallelism: poppler line ran in the background (longest, tens of minutes); worker → fmt → closure ran
in the foreground (fmt depends on the worker line's node twin). Asset dirs are disjoint, so no
cross-line interference.

## Per-asset sha256, run A vs run B

| Asset (release name) | bytes | run A sha256 | run B sha256 | match |
| --- | --- | --- | --- | --- |
| swiftlatexpdftex.worker.js | 3,157,498 | `ea25dc714172036732f50deb5ec402fd48522f808e264f19873f76721aa15cc9` | `ea25dc714172036732f50deb5ec402fd48522f808e264f19873f76721aa15cc9` | ✅ |
| swiftlatexpdftex.fmt | 17,670,154 | `345c540765bdedfb8bd01e5e7b2f280109d53865407c9e28c0c005ddc9691775` | `345c540765bdedfb8bd01e5e7b2f280109d53865407c9e28c0c005ddc9691775` | ✅ |
| pdftocairo.js | 5,631,169 | `60299ad26888e6b8c3caa9966db72c5e7f9ab8d94abc336568bbf990533fed84` | `60299ad26888e6b8c3caa9966db72c5e7f9ab8d94abc336568bbf990533fed84` | ✅ |
| texfiles.tar.gz | 1,811,520 | `63b58cbdc13159ffd5971ae432147bd334d7eeaa408bdad215a77d9069b4d18a` | `63b58cbdc13159ffd5971ae432147bd334d7eeaa408bdad215a77d9069b4d18a` | ✅ |

All four hashes also equal the pre-gate baselines recorded when each build line
first went green (worker/fmt/closure in this file's history; pdftocairo in the
spike-era vendored manifest). A==B == baseline → the committed source tree
rebuilds deterministically to the released artifacts.

*(2026-09-01: the pdftocairo row above is superseded by the checkout-path
independence fix — see the last section of this file. The worker, fmt and
closure rows stand.)*


Closure baseline moved 2026-08-31: the probe-union closure (195 files, `554e41d4...`)
was incomplete — packages preloaded in the probe format generate no file request, so
epstopdf-base.sty shipped without its hard RequirePackage targets and amsmath-family
blocks failed on-device with "File infwarerr.sty not found". The closure name list now
unions a hand-audited SUPPLEMENT (infwarerr, grfext, kvoptions, pdftexcmds, ltxcmds,
kvsetkeys, kvdefinekeys — see scripts/materialize-closure.py) → 202 files, new baseline
`63b58cbd...`. Worker/fmt/pdftocairo lines are untouched, so their baselines stand.

## Timings (observed)

| Line | run A | run B |
| --- | --- | --- |
| worker | ~227 s | ~227 s |
| fmt (2 internal runs) | ~140 s | ~140 s |
| closure (materialize + pack) | ~27 s | ~27 s |
| poppler (full line) | ~7 min (see note) | ~6.5 min (see note) |

## Poppler-line fixes required for clean replay (2026-08-31 round)

The committed `scripts/build-pdftocairo.sh` was **not cleanly replayable**; that
round made three changes.
Each is product-neutral (verified: final artifact byte-identical to the pre-gate baseline hash above):

1. **cairo libpng resolution pinned to the emsdk sysroot port (1.6.58).** Without a `libpng.pc`
   shim, meson falls back to cairo's vendored libpng subproject (1.6.37). That (a) compiles
   cairo's png code against 1.6.37 headers while the final link provides sysroot 1.6.58 — a real
   (small) artifact difference vs the pre-gate artifact — and (b) adds a `pngtest` executable whose emcc
   link cannot resolve `__resumeException` (objects compiled with `-fexceptions` reference the JS-EH
   symbol; meson's link line omits the exception runtime; emsdk 6.0.8 defaults
   `DISABLE_EXCEPTION_CATCHING=1`). Fix: stage_cairo writes `$PREFIX/lib/pkgconfig/libpng.pc`
   (sysroot shim) and passes `--wrap-mode=nofallback` → system libpng 1.6.58, pngtest absent.
2. **poppler object check path.** CMake emits sibling poppler objects under
   `utils/CMakeFiles/pdftocairo.dir/__/poppler/` (its `..` encoding); the committed check looked
   for `../poppler/`. Fixed to `__/poppler/` (matches what stage_link already used).
3. **Restored `local OBJ=`** declaration in stage_poppler (lost during that round's editing; the check loop
   needs it).

## Post-review verification (first fix pass)

Review finding: the committed tree was not self-contained — `build/cross/emscripten-crossfile.meson`
(the meson cross file all four meson stages read) was an untracked, hand-created input, so a fresh
clone could not replay the poppler line at all. **Fix:** the script now emits the cross file itself
(heredoc at startup, byte-identical to the file it replaces; `build/cross/` stays gitignored).

Covering verification (closes the cross-file finding and the "no uninterrupted full-clean run of
the final script" finding together): one **uninterrupted** full-clean invocation of the exact HEAD
script with `build/cross/` deleted up front —

```
rm -rf build/stamps build/out build/{freetype,pixman,fontconfig,cairo,poppler,prefix,cross}
bash scripts/build-pdftocairo.sh        # rc=0, 382 s, no manual intervention
sha256sum build/out/pdftocairo.stripped.js
# 60299ad26888e6b8c3caa9966db72c5e7f9ab8d94abc336568bbf990533fed84  (5,631,169 B — matches the table)
```

The cross file was regenerated by the script; every stage ran from scratch in one process; the
artifact hash equals the gate table above and the pre-gate baseline. The committed tree is now
self-contained for the poppler line.

## Known concern (honest)

During that round's editing the poppler line's `cmake --build "$B" --target pdftocairo || true` step was
accidentally deleted (edit churn), so the first clean runs configured poppler but never built its
objects; the gate round recovered by running that build step manually before `link strip`. The step
was restored in the final commit and the full script poppler path re-validated (configure → build →
link → strip → artifact hash matches the table above). Root cause of the intermediate failures was the deleted line, not the toolchain.

## S1 closure re-pack gate — 2026-09-01

**Date:** 2026-09-01 (repo main)
**Result:** **PASS** — closure-line double run byte-identical and equal to the committed
tarball; the three untouched lines still hash to their 2026-08-31 baselines; engine-v1 fingerprint
recorded.
**Scope (honest):** only the closure line was rebuilt (the S1 plan changed nothing else).
Worker/fmt/pdftocairo are untouched since that round, so per its precedent ("untouched lines →
their baselines stand") the 2026-08-31 double run remains their determinism evidence; this gate
re-asserts their artifact hashes instead of rebuilding them (~15 min poppler rebuild would
add zero new information).

### Protocol actually run

Closure double run (same per-line commands as the table above, closure row):

- **Run A** — `rm -rf build/closure-staging build/texfiles.tar.gz` → `python3
  scripts/materialize-closure.py && sh scripts/pack-closure.sh` →
  `pack ok: files=619 bytes=3792364 sha256=a60d17ab…` (~85 s)
- **Run B** — full clean of the closure line again, independent wall-clock window →
  identical `pack ok` line; A==B byte-identical (sha256 diff empty) (~103 s)
- **Committed-bytes assertion** — run A equals the committed tarball (3,792,364 B,
- **Derive re-assertion** — `python3 scripts/derive-closure.py` → `git diff --quiet --
  closure/closure-list.txt` passes: regenerated list (619 names, sha256 `0b2ee353…`) is
  byte-identical to the committed snapshot.
- **Standing-baseline assertions** — sha256 of the current worker/fmt/pdftocairo artifacts
  equals the 2026-08-31 table (below); no mismatch → no drift → no rebuild.

Both materialize runs printed `list=619 materialized=619 missing=0`, `basename_fallback=0`,
`staging_bytes=19172105` (18.28 MiB), `staging_tree_files=619 == list OK` (202 files took
~27 s for the 202-file era; 619 take ~85–103 s).

### Per-asset sha256 + evidence source

| Asset (release name) | bytes | sha256 | evidence |
| --- | --- | --- | --- |
| swiftlatexpdftex.worker.js | 3,157,498 | `ea25dc714172036732f50deb5ec402fd48522f808e264f19873f76721aa15cc9` | unchanged through the 2026-09-03 rebuild (pinned as unchanged-asset) |
| swiftlatexpdftex.fmt | 18,188,217 | `7e6c2adc478d1eee4b90e26b1c689497816272d1732056c7c3c0f25f7ee5baf9` | 2026-09-03 rebuild: TL2025 preload set, arrows.meta demoted to runtime-only |
| pdftocairo.js | 5,630,761 | `3d5a1d4e4da59d45478451ef2c2e4fc5e519b6c9872187ddcd98358f796a26c3` | unchanged through the 2026-09-03 rebuild (pinned as unchanged-asset) |
| texfiles.tar.gz | 6,807,706 | `246c5df8aca5450462b79503ccec691abafb12a89a1e946866491d447742836d` | 2026-09-03 rebuild: 972-member closure (619-name list union font whitelist) |

### engine-v1 manifest (generated after run B)

`bash scripts/make-manifest.sh` → `build/engine-manifest.json` (gitignored; values recorded
here, file ships as a release attachment). engineVersion `swiftpdftex-v1`, baseUrl
`https://github.com/WeMingT/texkit-swiftlatex/releases/download/engine-v1/`.

hashes above = `b853f8c70b4197ee83f86946497b1d4f9cbf7dce583c83e043fbcab0950ba519`
(regenerated 2026-09-03 by the engine-v1 rebuild - the TL2025 preload fmt and
the 972-member font-mirror closure; `0867ec1d…` and its predecessors are
superseded with it).

### Total size vs limits

The final engine-v1 assets in the table total **33,784,182 B (32.22 MiB)**.
The earlier 30,250,763 B figure used the smaller closure before the font
whitelist expansion. The current four-asset limit is **52,428,800 B
(50 MiB)**. Engine v2 totals 45,991,727 B; its identities are recorded below.

### Reconciliation vs the plan's predictions

Full detail lives in docs/closure-tl2025-delta.md (the "S1 maximal closure
materialization" and "Supplement notes" sections);
not duplicated here.

| Metric | predicted (plan) | actual | deviation |
|---|---|---|---|
| closure files | ~572 | 619 | +47 = 18 supplement blind spots + 20 PSTricks option-gated + siunitx chain + TL2025 restructures |
| texfiles.tar.gz | ~3.1 MiB | 3,792,364 B (3.62 MiB) | ≈ +16% (compression-ratio shift; measured +16.2% at 601 files) |
| four-asset total | ~28.4 MiB | 28.85 MiB | ≈ +1.5%, absorbed by estimate headroom; warning line untouched |

## pdftocairo checkout-path independence — 2026-09-01

**Date:** 2026-09-01 (repo main)
**Result:** **PASS** — the pdftocairo asset builds byte-identically from
three different checkout paths; path-derived strings eliminated.

**Finding.** A cold-start verification (fresh clone of the release tree into
an empty directory, complete build from scratch) produced a pdftocairo.js
that differed from the standing baseline (+117 B in the wasm). Root cause:
compile-time constants baked the build prefix into the binary —

- fontconfig: `FONTCONFIG_PATH` = `<prefix>/etc/fonts`, `FC_CACHEDIR` =
  `<prefix>/var/cache/fontconfig`, the template dir
  `<prefix>/share/fontconfig/conf.avail`, and the fonts.conf template
  carrying the same values;
- poppler: `POPPLER_DATADIR` = `<prefix>/share/poppler`.

A same-path double run cannot see this class — both runs embed the same
absolute path — which is why the 2026-08-31 gate passed while the artifact
was still path-dependent. The finding also closed a privacy gap: the
previous artifact embedded the build machine's home directory (inside the
wasm, base64-wrapped in the single-file js).

**Fix** (`scripts/build-pdftocairo.sh`):

- fontconfig configures with a fixed `--prefix /usr --sysconfdir /etc` and
  `-Dcache-dir=/var/cache/fontconfig`, so every baked constant is a fixed
  neutral string; the actual install is staged via
  `meson install --destdir build/fontconfig-stage` and consumed from there
  (staged `.pc` files rewired to the staging tree so cairo/poppler resolve
  headers and libs normally);
- `--force-fallback-for=expat` pins the expat dependency to the wrap
  subproject — pkg-config could otherwise pick up a stale expat from an
  earlier build under `$PREFIX`, which the destdir staging would not carry;
- poppler passes `-DPOPPLER_DATADIR=/usr/share/poppler`.

**Verification** — three full from-scratch builds of the poppler line
(freetype, pixman, fontconfig, cairo, poppler, link, strip — all stamps
cleared each time) at three different checkout paths:

| checkout path | pdftocairo.stripped.wasm | pdftocairo.stripped.js |
|---|---|---|
| cold-start clone A | `c9cb8293e868acf7fec886e3b74bcd32287120ef400cb5b39c13c49d689432f6` | `3d5a1d4e4da59d45478451ef2c2e4fc5e519b6c9872187ddcd98358f796a26c3` (5,630,761 B) |
| clone A moved to a second path, full re-clean | identical | identical |
| main tree | identical | identical |

`strings` over the wasm: zero occurrences of any checkout path; the neutral
constants (`/etc/fonts`, `/var/cache/fontconfig`,
`/usr/share/fontconfig/conf.avail`, `/usr/share/poppler`) present.
Functional parity on the rebuilt artifact: pdftocairo smoke 4/4 byte-identity
checks true; corpus gate full run **Overall PASS**; the other three assets
are path-free (the worker rebuilt byte-identically inside the cold start
itself).

### Superseded values

| Item | superseded (2026-08-31 baseline) | current |
|---|---|---|
| pdftocairo.js | `60299ad2…` (5,631,169 B) | `3d5a1d4e…` (5,630,761 B) |
| fingerprint | `4a3a9dc5…` | `cb48c338…` |

*(The `cb48c338…` fingerprint above was itself superseded later the same day
by the pdftex.map header sanitization — see the next section.)*

## texfiles closure: pdftex.map header sanitization — 2026-09-01

**Date:** 2026-09-01 (repo main)
**Result:** **PASS** — machine-identity strings eliminated from the closure
tarball; double-run byte-identical; corpus gate full run Overall PASS.

**Finding.** The pre-release audit (four read-only agents over the release
surfaces: tracked text, binary attachments, docs/scripts, repo shape) found
that `pdftex.map` — the only updmap-generated file in the closure — carries
its generating environment as comment header lines:
`% /home/<user>/texlive/2025/texmf-var/...` (the map's own path and the
updmap log path). Same leak class as the pdftocairo path leak: the strings
are deterministic on the build machine, so same-machine rebuild gates are
blind to them. Everything else scanned clean (all 74 tracked files, the
other four release attachments including decoded base64 payloads, tar
metadata — normalized uid/gid 0, empty uname/gname, epoch mtimes — and the
commit identity).

**Fix** (`scripts/materialize-closure.py`):

- staged `*.map` files get `%`-comment lines containing the build machine's
  absolute home path rewritten to a fixed neutral note (map parsers ignore
  comment lines — functionally neutral, verified below);
- a new leak gate scans every staged file's bytes for the build machine's
  home path and hostname (all derived at runtime) and fails the run on any
  hit — this class of leak is now a build failure, not an audit finding.
  *(Refinement 2026-09-01, from the first CI run of the closure-repro
  workflow: the original gate also scanned the bare username, which
  false-positived on the CI container — its username is `root`, a common
  word present in 38 upstream TeX files, and TeX macro names like
  `\uproot@` collide with any user@host-shaped pattern. The username now
  rides only inside the home-path needle; user@host leaks remain covered
  by the hostname needle, and tar uname is normalized empty by
  pack-closure.sh. Poison-fixture re-verified: a home-path canary still
  fails the gate, a simulated container identity passes it clean.)*

**Verification** — full clean double run:

```
python3 scripts/materialize-closure.py   # sanitized_map_header: pdftex.map (2 comment line(s))
                                         # identity_scan: staging clean (...)
sh scripts/pack-closure.sh               # pack ok: files=619 bytes=3792350 sha256=22017883…
```

Run A == run B byte-identical (`22017883…`); derive re-check byte-identical
(619 names unchanged); independent scan of all 620 tar members for
home/username/hostname/workspace strings: zero hits; corpus gate full run on
the sanitized tarball: **Overall PASS** (compiles and SVG outputs unchanged —
the comment rewrite is functionally neutral).

### Superseded values

| Item | superseded | current |
|---|---|---|
| texfiles.tar.gz | `a60d17ab…` (3,792,364 B) | `22017883…` (3,792,350 B) |
| fingerprint | `cb48c338…` | `0867ec1d…` |

## CI closure reproduction — 2026-09-01

**Result:** **PASS** (third run) — the closure line rebuilds byte-identically
on a foreign GitHub runner inside the digest-pinned frozen TL2025 image
(`texlive/texlive@sha256:f25ee2dc…`, tlnet-final), proving the closure
tarball carries no build-machine identity. The two earlier runs are part of
this record: the first exposed a real gate design flaw (below), the second
produced the baseline delta data.

**Gate false-positive finding (run 1).** The leak gate originally scanned
the bare username; on the CI container the username is `root` — a common
word present in 38 upstream TeX files — so the gate failed on clean
content (TeX macro names like `\uproot@` also collide with any
user@host-shaped pattern). On the author machine the needle (`mingwei`)
never collides, which is why the gate looked clean locally. Fixed by
dropping the bare-username needle (see the refinement note in the map
sanitization section); poison-fixture re-verified both directions.

**Baseline delta (run 2).** The frozen-image build vs the released
tarball: released-only 0, built-only 0, content-differing **1** —
`pdftex.map`. The 618 upstream package files are byte-identical across
the author's 2025-11 TL2025 tree (revision 76773) and the frozen
tlnet-final tree; `pdftex.map` is an updmap-generated per-install state
file (texmf-var), regenerated by each installation's updmap run, so it
differs between any two installs.

**Two baselines, deliberately.** The engine-v1 release tarball
(`246c5df8…`, 6,807,706 B) was built on the author's 2025-11 tree,
coherent with the fmt asset built on the same tree. The CI gate pins the
frozen-image baseline (`4d9242b0…`, 6,807,723 B) — reproducible by anyone
via the pinned digest. The one-member delta is reported informationally
on every CI run. A future engine release may re-baseline fmt and closure
together on the frozen image (fmt would have to be rebuilt too — it embeds
the same-tree pdflatex state); that is deliberately deferred so the
release assets keep single-tree coherence.

Re-measured for the rebuilt closure on 2026-09-04: the frozen baseline
digest was derived without a local docker pull by streaming the pinned
image's 2.2 GB tree layer from the registry and extracting the 972 staging
sources — 971 of 972 byte-identical to the author tree, `pdftex.map` the
only difference (its image copy carries /usr/local header paths and
groff-encoding body lines the author's updmap run lacks, so it stages
unmodified where the author's needs header sanitization). The gate's
expected digest follows from that one swapped member plus the
deterministic pack.

## CJK add-on assets

Verified 2026-11-09. The XeTeX CJK add-on was built from the same source
revision in two independent checkouts mounted at `/src/texkit-swiftlatex`
and `/work/pathcheck/texkit`. Both complete builds and validation suites
passed. All eight assets and `cjk-manifest.json` were byte-identical between
the two checkout paths.

| Asset | Bytes | SHA-256 |
|---|---:|---|
| `xetex.worker.js` | 118463 | `47165204e76b755ff6b7907a71dbab7a8cadab32a2004b1fa3739faf63b74972` |
| `xetex.wasm` | 4156561 | `24f1f145468ee95b099cf70b621bb5715c5c9ac98eea8f4d052b80e4c62b7c14` |
| `xelatex.fmt.gz` | 3905150 | `ee7d25f1986393173c5ebb2453a3ebf35776881871ba3d0518ab02ca8af0d2f0` |
| `texfiles-xetex.tar.gz` | 3811756 | `3e2d8ce1ad590a90d4974917b45dbc3c5b1d1490b29a79d371f271ffabc21dbe` |
| `fonts-zh-hans.tar.gz` | 5773943 | `2800c04118f8d730142be8e7303a69b4b2f1804f1aeb3d931f0ee39db9fad62a` |
| `fonts-zh-hant.tar.gz` | 11205677 | `2a16a290ba0bda0964b694110264ed560b9a4eb5a6c9ca8277b928b7850e3cdc` |
| `fonts-ja.tar.gz` | 6038068 | `180b497bb721ee45febb5ff135a08fe015581b9517a5989ed1ebf2465ecb0d43` |
| `fonts-ko.tar.gz` | 6072833 | `9c5ef732b33bf35e29c52e34e39a9e3968a57858f6eea0353576a1125c65cfa6` |

CJK fingerprint: `89cbd7f70ff34b92a1cfa2e725336c4fab01c9a59a72be5fb10083cc453dc025`.

Core fingerprint: `b853f8c70b4197ee83f86946497b1d4f9cbf7dce583c83e043fbcab0950ba519`.

The builder uses these pinned base images:

- TeX Live: `texlive/texlive@sha256:f25ee2dcd00f58198f918064f4a1c8562410b33e84155bd55b02b419d73d9391`.
- Emscripten SDK: `emscripten/emsdk@sha256:8714ed3a9fb585e662c931259a996bac36a57a8dd34b81e8277436fd77364475`.
## Engine v2 assets

The synchronous worker embeds wasm without Asyncify. The format preloads
pgfplots from the frozen TeX Live 2025 tree and routes T1 and TS1 text to
Latin Modern. The 1,416-member closure contains a font map trimmed to its
TFM members. The converter retains engine-v1 bytes.

| Asset | Bytes | SHA-256 |
|---|---:|---|
| swiftlatexpdftex.worker.js | 2,080,266 | `7bd90f2e76eb19171f2ca63b222114eb66c55a2ff81cbe36e4c1d5e7eb85df46` |
| swiftlatexpdftex.fmt | 22,616,021 | `1972b46331c9d39a7a3db852367a134dbc214b1a5c718904abb1ba3263d0e451` |
| pdftocairo.js | 5,630,761 | `3d5a1d4e4da59d45478451ef2c2e4fc5e519b6c9872187ddcd98358f796a26c3` |
| texfiles.tar.gz | 15,664,679 | `f45cde7d3c05032b1dfb3d84627006dc4d4bce38a4e3d0cbd4bd7d36315f8efc` |

Total: **45,991,727 B (43.86 MiB)**, below 52,428,800 B. Fingerprint:
`c02bd902278033b5b4f976f4845bf2eaa9b45351e4541cd1c507d9508cffbad6`.

Build inputs, also pinned in toolchain.lock.json:

- `emscripten/emsdk@sha256:8714ed3a9fb585e662c931259a996bac36a57a8dd34b81e8277436fd77364475`
- `texlive/texlive@sha256:f25ee2dcd00f58198f918064f4a1c8562410b33e84155bd55b02b419d73d9391`

Two independent format builds compare byte for byte and serve 354 format
inputs, including pgfplots.sty. The `inlined` metadata additionally records
closure/fmt-font-redirect.tex, 2,822 bytes, SHA-256
`64fdb75ada7ae5590ac0dadf8506222f33a5a98e4ade782231772b3d847ba743`.
It is inserted before package and library preloads and does not enter the
served TeX Live member set.
The preload declaration executes in file order. Immediately after pgfplots,
it inlines closure/fmt-pgfplots-hint.tex, 119 bytes, SHA-256
`515dd1db2d5a1981f01a52903d09979980be213f94487e6557d515bfebc3d3a5`,
to make the compatibility version hint opt-in. This setting does not select
a different compatibility level or change the rendered figures.

The closure is the union of 765 listed names and 788 selected font files.
Its generated map contains 403 records in 23,817 bytes. Font coverage is
checked from the actual packed files, including the 236-metric, 92-outline,
eight-encoding Latin Modern subset.

The 68-case corpus gate passes with its declared success, failure and
limitation expectations, alongside the fixed error and warm-worker cases.
The current format preserves every successful SVG from the preceding format:
64 byte-identical outputs, including four declared limitations. Its 354 stock
input paths, sizes and hashes are unchanged. The compatibility hint and its
related notification are removed from logs; remaining differences are only
whitespace and TeX line folding.

Earlier browser verification used the preceding format with SHA-256
`d73e0111e940f7c63fc54806d3ff7bbf6a0fc8b9dd3a7381b29370b64488f915`
and the same worker, converter and closure. Thirty unchanged-source figures
were byte-identical to the earlier engine. Chromium and WebKit each passed
the 27-case comparison and 15 representative new cases, with actual
PDF/log/SVG/metadata checks repeated offline. The 25 shared successful browser
figures were byte-identical; rejected identity, expectation and damaged-output
controls verified that those checks can fail.

### Two-checkout verification

Two clean checkouts of source commit `12a62080e211f95deb176972e1e05e106aa55176` rebuilt the
worker, format, closure, manifest and TeX source distribution with the pinned
offline builder. Their container checkout paths and Emscripten caches were
distinct. Both caches rebuilt port and system libraries from verified pinned
sources without copying compiled objects. The first checkout's existing build
was reused for a fresh complete gate run; the second rebuilt all assets from
its independent sources and cache.

| Container checkout | Offline build (s) | Release gates (s) | All generated release files |
|---|---:|---:|---|
| /src/texkit-swiftlatex | 316.864 | 173.075 | Byte-identical |
| /work/pathcheck/texkit | 313.426 | 175.211 | Byte-identical |

Both checkouts passed all ten release gates and the filtered source privacy
check, including artifact identity, format double-build agreement, the three
compatibility hint cases, all 44 redirect declarations, the 1,416-member
closure without preloaded kernel font definitions, 64 protocol cases, result
checker controls, the complete 68-case corpus, source coverage, licensing and
the 50 MiB runtime budget. All seven generated files were directly compared
byte for byte: four runtime assets, engine manifest, source archive and source
identity. The worker, converter and closure also match the preceding build.
The 354 format input names and order, stock paths, sizes and hashes remain
unchanged at both paths.

The recorded closure size and SHA-256 match the closure reproducibility
workflow. The generated manifest is committed as release/engine-manifest.json;
its SHA-256 is `00419da810523c749a82dc0665e8750b898969779a3ae7b14e6e583ef2850b30`.
CI execution and comparison of its outputs with these files remain unverified.

## TeX source distribution

`tex-sources.tar.gz` is a separate source distribution. It is not an engine
runtime asset and is not included in the four-asset fingerprint or downloaded
by the plugin. `release/tex-sources.json` is a JSON object with `name` (the
literal filename `tex-sources.tar.gz`), `bytes` (the compressed byte count)
and `sha256` (64 lowercase hexadecimal characters). The workflow checks this
identity before uploading, publishing and verifying public downloads.

`closure/tex-source-policy.json` fixes the stock format input paths, sizes and
SHA-256 hashes, and names the original package containers to include. The
frozen TeX Live package database supplies each container's revision, byte
count and SHA-512. Sources are fetched and verified during the online phase;
staging, packing, format-input coverage and documented-source checks run in
the offline builder. The package contains `tex-sources-manifest.json` with
schema version 1, the frozen database SHA-256 and a `files` array. Each payload
record contains `path`, `bytes` and `sha256`; official archive records also
contain `package`, `revision`, `kind` and `sha512`. The manifest excludes
itself from its payload inventory. Format paths are relative to the TeX Live
installation root, and original containers live under `archives/`.

The outer tar uses sorted paths, ustar format, epoch timestamps, numeric
owner/group zero and normalized permissions. `gzip -n` suppresses timestamps
and original filenames. Nested official `.tar.xz` containers retain their
original bytes and metadata, and the artifact scanner inspects their decoded
content for machine identity. The engine manifest structure, asset order and
fingerprint algorithm remain unchanged.

The compressed source distribution is **31,413,632 B**, SHA-256
`fa6613da5a9fd8338ecdb88cd69a4e8dcf59a0dea6456b6e3002da00e48c70b6`. Its 517 payload files comprise 354 stock format inputs,
123 runtime archives, 36 source archives and four documentation archives,
plus the internal manifest. Documentation is included only for algorithms,
endfloat, Latin Modern and mhchem to carry their required license, file list
or explanatory material. Offline coverage verifies all 354 format inputs and
163 official archive SHA-512 values, as well as all 44 documented docstrip
inputs, 156 source references and 128 distinct source members.

## CJK engine-v2 compatibility — 2026-11-19

This verification supersedes the asset and compatibility identities in the
2026-11-09 CJK add-on record above. Two independent checkouts of the same
source completed the full offline build and validation suite with distinct
checkout paths and empty Emscripten caches. The pinned base images are
unchanged. Both runs rebuilt the engine, font subsets, format and closure.

| Checkout | Complete build (s) | Complete validation (s) | Result |
|---|---:|---:|---|
| First | 5351.330 | 6628.914 | Passed |
| Second | 5843.139 | 7071.982 | Passed |

All eight assets, the generated manifest, raw and compressed format, eight
OTF files, closure list, core path table, license snapshot and committed
release manifest were compared directly: 23 files were byte-identical.
The four font archives are included among the eight assets. Closure files
regenerated without a tracked difference in either checkout.

| Asset | Bytes | SHA-256 |
|---|---:|---|
| `xetex.worker.js` | 118,463 | `47165204e76b755ff6b7907a71dbab7a8cadab32a2004b1fa3739faf63b74972` |
| `xetex.wasm` | 4,156,561 | `24f1f145468ee95b099cf70b621bb5715c5c9ac98eea8f4d052b80e4c62b7c14` |
| `xelatex.fmt.gz` | 3,905,274 | `fc7fd49ef46d4ffdecba3049bc57ac78f3a3351701bee87496927ab4d94f468a` |
| `texfiles-xetex.tar.gz` | 3,361,741 | `4229f3c1684f5f4778ac1972aa528ba8ef9be1d9f898553973d9acd3eda295df` |
| `fonts-zh-hans.tar.gz` | 5,773,943 | `2800c04118f8d730142be8e7303a69b4b2f1804f1aeb3d931f0ee39db9fad62a` |
| `fonts-zh-hant.tar.gz` | 11,205,677 | `2a16a290ba0bda0964b694110264ed560b9a4eb5a6c9ca8277b928b7850e3cdc` |
| `fonts-ja.tar.gz` | 6,038,068 | `180b497bb721ee45febb5ff135a08fe015581b9517a5989ed1ebf2465ecb0d43` |
| `fonts-ko.tar.gz` | 6,072,833 | `9c5ef732b33bf35e29c52e34e39a9e3968a57858f6eea0353576a1125c65cfa6` |

CJK fingerprint: `2fc4a63fc032efc419571b732216dd8f22b620debdcd88bfb3d860b06600944a`.
Manifest SHA-256: `5b25d14b7030e7007f3324a72ef6464af2d8437e5f600d8734f3cd4caed625cc`.
Core fingerprint: `c02bd902278033b5b4f976f4845bf2eaa9b45351e4541cd1c507d9508cffbad6`.
The required engine-v2 manifest SHA-256 is
`00419da810523c749a82dc0665e8750b898969779a3ae7b14e6e583ef2850b30`.
The four core assets remain 45,991,727 B, below the 50 MiB limit.

The core contains 1,416 ordinary files totaling 29,471,614 uncompressed
bytes. Every file has one unique destination in
`closure/xetex-core-paths.tsv`, with no omissions or overrides. The delta
contains 204 runtime files totaling 8,584,137 uncompressed bytes, plus the
81,891-byte path table. Its packed identity appears above. The generated
PDF font map has 403 rows and 23,817 bytes, SHA-256
`ffa08380d3f0e65b41bb42565897c19846b3f352cab378aa77bb6f654cc27c52`;
it is byte-identical to the core map and does not enter the delta.

The format preloads no packages or TikZ libraries. It inlines
`closure/fmt-font-redirect.tex` exactly once before the dump, routing T1
and TS1 Computer Modern text families to Latin Modern. The raw format is
5,946,585 B, SHA-256 `55a4b4d4a334f9531690cdaf29ff94e1f33d9b7185d254b6df7c42d865a6ae99`. Both format builds and their
gzip outputs agree in each checkout. All 250 recorded format inputs were
checked; 247 stock files were verified against the frozen TeX Live sources,
and all 163 existing official package archives retained their identities.

Each complete run passed both 210-case closure matrices and the 210-case
session and worker matrices: 188 supported successes, four declared
limitations with successful output, and 18 expected TeX errors. The 192
successful PDF/SVG pairs agreed between session and worker and between
checkout paths. The earlier 174 cases remain covered; all 157 successful
pairs with unchanged source match the preceding CJK output. The three
changed inputs are the tikzlings example and the Palatino and general font
matrices.
Native execution and comparison each passed all 84 applicable cases.

The declared core failures remain failures, including missing `cancel.sty`.
The complete TeX Live installation can compile that reference case; its
native result is informational because the runtime closure omits the
package. Reference resolution, legend references, multiple pages and T1
Computer Modern substitution retain their declared limitation checks.

Both runs passed all 21 worker protocol checks, session A lifecycle checks,
font visibility and fallback checks, glyph and Jamo checks, stream cleanup,
stack restoration, and recovery after reaching the 268,435,456-byte linear
memory cap. Session B retained all 50 samples and passed all checks in these
runs; only its existing `lc-50-runs` performance check is exempt.

| 50-run series | Maximum reset (ms) | Maximum linear bytes | RSS50 minus RSS5 (B) |
|---|---:|---:|---:|
| First Session A | 13.676771 | 247,070,720 | 356,352 |
| First Worker | 14.373014 | 233,766,912 | 131,072 |
| Second Session A | 14.569606 | 247,070,720 | 1,048,576 |
| Second Worker | 18.021805 | 233,766,912 | 393,216 |

Every reset in these A and worker 50-run series stayed below 100 ms.
RSS growth stayed below
8,388,608 B, and the final five group medians did not strictly increase.
All sampled streams returned to baseline and reusable applet stack pointers
matched their initialization values. Worker measurements use explicit GC
and `maxYoungGenerationSizeMb: 8`; RSS covers the entire Node process,
including its host and worker. This is a measurement condition. Production
runtime memory and young-generation budgets require separate verification.

The base group is 11,542,039 B with
9,429,481 B remaining below 20 MiB. Language archive
headroom below 16 MiB is zh-Hans 11,003,273 B, zh-Hant 5,571,539 B, ja 10,739,148 B, ko 10,704,383 B.
Strict artifact scans passed for both checkout paths, including paired
JS/wasm, inline converter wasm, raw/compressed format and all archives.
Scanner rejection controls, core identity and mapping controls, the exact
font whitelist, license self-tests and the 204-path/60-package license
check all passed. No unsupported-engine directory or extra font was added.

These checks can be reproduced with `scripts/build-cjk.sh all` and
`scripts/check-cjk.sh`. Their JSON evidence is generated under
`build/cjk/closure-record-full-map`, `build/cjk/closure-record`,
`build/xetex/matrix-out`, `build/cjk/matrix-worker`,
`build/xetex/native-out`, `build/xetex/lifecycle-out` and
`build/cjk/worker-tests`. These measurements describe the verification
performed on 2026-11-19. The current release validation protocol follows.

## CJK release validation

Before release, freeze the source commit and validate it in three stages:

1. Run `scripts/run-ci-topology.py` against that commit and
   `.github/workflows/cjk-build.yml`. The engine, assets and gates jobs each
   use a fresh checkout and build directory. Pass only the artifacts declared
   by the workflow between jobs, verify their members and hashes, and run
   every build and gate step. This complete local run uses no build or matrix
   output cache. The gates job verifies and reuses the assets job's closure
   derivation, including its inputs and generated outputs.
2. Run `scripts/check-path-variant.py` against the same commit, using the
   successful topology run as its reference. Build in a fresh checkout under
   a mount path of different length. Rebuild the engine, fonts, format,
   worker and archives from the committed closure. Compare all eight assets,
   `cjk-manifest.json`, and the engine JavaScript and WebAssembly byte for
   byte with the topology outputs. This stage does not run the case matrix.
3. Build and run the complete gate set independently in CI at the same
   source commit. Download its eight assets and manifest, verify the artifact
   digest, and compare every file byte for byte with the committed manifest
   and the local topology outputs. CI also verifies that container-written
   files return to the checkout owner and remain writable by the runner.
   Restored download caches must pass their original checksums; source
   checkouts, build outputs and matrix results are not restored from caches.

Release validation requires all three stages to pass. The existing asset
size, privacy, licensing, runtime and determinism gates remain mandatory.
Development stamp hits, matrix cache hits and diagnostic replays do not
replace these stages.
