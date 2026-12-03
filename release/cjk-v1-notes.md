# CJK add-on assets (cjk-v1)

The add-on provides a XeTeX WebAssembly engine and language font packages:

| Asset | Purpose |
| --- | --- |
| `xetex.worker.js` | Worker protocol and runtime loader |
| `xetex.wasm` | XeTeX and xdvipdfmx engine |
| `xelatex.fmt.gz` | LaTeX2e format from frozen TeX Live 2025 |
| `texfiles-xetex.tar.gz` | Runtime files supplementing the engine-v2 closure |
| `fonts-zh-hans.tar.gz` | Simplified Chinese Regular and Bold font subsets |
| `fonts-zh-hant.tar.gz` | Traditional Chinese Regular and Bold font subsets |
| `fonts-ja.tar.gz` | Japanese Regular and Bold font subsets |
| `fonts-ko.tar.gz` | Korean Regular and Bold font subsets |

The `cjk-build` workflow builds from pinned sources in digest-pinned TeX Live
2025 and Emscripten images. It verifies the full corpus through the runtime
and worker, compares successful PDF bytes, and checks font fallback, reset,
memory limits, artifact identity and licenses. Assets are published only
when the generated manifest matches `release/cjk-manifest.json` byte for
byte. The manifest records the SHA-256 and byte count of each asset and the
engine-v2 core fingerprint. The first four assets total at most 20 MiB;
each language package is at most 16 MiB.

The format preloads no packages or TikZ libraries. It inlines the shared
text font redirect once, routing T1 and TS1 Computer Modern text families
to Latin Modern.

The linked engine follows the GPL-3.0/AGPL-3.0 combination route, with the
compatible license options and source/relinking inputs recorded in this
repository. libpaper is excluded. Noto Sans CJK font subsets retain OFL-1.1;
unmodified TeX runtime files retain their individual licenses and notices.
See [THIRD-PARTY-NOTICES.md](https://github.com/WeMingT/texkit-swiftlatex/blob/cjk-v1/THIRD-PARTY-NOTICES.md) for component
attributions, license choices and obligations. The manifest and notices
are also included as release attachments.

Verified 2026-11-19 in two independent checkout paths: all eight assets and
the manifest were byte-identical after complete builds and validation.
Both session and worker passed all 210 corpus cases with their declared
success, error and limitation expectations; 192 successful PDF/SVG pairs
agreed. Native execution and comparison each passed 84 applicable cases.
All 21 worker checks and the 50-run reset, memory, cleanup and recovery
checks passed. See [the verification record](https://github.com/WeMingT/texkit-swiftlatex/blob/cjk-v1/docs/determinism.md#cjk-engine-v2-compatibility--2026-11-19).

The required core fingerprint is `c02bd902278033b5b4f976f4845bf2eaa9b45351e4541cd1c507d9508cffbad6`.
Its 1,416 files have complete unique path mappings. The delta adds 204
runtime files (8,584,137 uncompressed bytes); the 403-row PDF font map is
identical to the core map and needs no override. The base assets total
11,542,039 B, leaving 9,429,481 B below 20 MiB. Language packages retain
their recorded identities and remain below 16 MiB each. The CJK fingerprint
is `2fc4a63fc032efc419571b732216dd8f22b620debdcd88bfb3d860b06600944a`.
The manifest SHA-256 is `5b25d14b7030e7007f3324a72ef6464af2d8437e5f600d8734f3cd4caed625cc`.
