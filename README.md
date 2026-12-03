# texkit-swiftlatex

This repository builds the SwiftLaTeX pdfTeX WebAssembly engine that TeXKit uses to render TikZ diagrams in Obsidian. TeXKit compiles figures with pdfTeX and converts the resulting PDF to SVG with Poppler's pdftocairo.

## Engine releases

Each release contains four runtime assets. The roles below describe how TeXKit 0.7.0 uses the engine.

| Runtime asset | Role in TeXKit 0.7.0 | [engine-v1](https://github.com/WeMingT/texkit-swiftlatex/releases/tag/engine-v1) (bytes) | [engine-v2](https://github.com/WeMingT/texkit-swiftlatex/releases/tag/engine-v2) (bytes) |
| --- | --- | ---: | ---: |
| `swiftlatexpdftex.worker.js` | Compiler worker bundled in `main.js` | 3,157,498 | 2,080,266 |
| `pdftocairo.js` | Converter whose glue and WebAssembly are bundled in `main.js` | 5,630,761 | 5,630,761 |
| `swiftlatexpdftex.fmt` | TeX format file, downloaded or imported at runtime | 18,188,217 | 22,616,021 |
| `texfiles.tar.gz` | TeX support files, downloaded or imported at runtime | 6,807,706 | 15,664,679 |

Both releases also attach `engine-manifest.json` with byte counts and SHA-256 checksums, and `THIRD-PARTY-NOTICES.md`. The `engine-v2` release also attaches the TeX source distribution, `tex-sources.tar.gz`.

## Offline use in TeXKit

Offline import is available starting with TeXKit 0.7.0. Each TeXKit version pins a specific engine release. TeXKit 0.7.0 uses **engine-v2**.

1. On a device that can reach GitHub, download only [`swiftlatexpdftex.fmt`](https://github.com/WeMingT/texkit-swiftlatex/releases/download/engine-v2/swiftlatexpdftex.fmt) and [`texfiles.tar.gz`](https://github.com/WeMingT/texkit-swiftlatex/releases/download/engine-v2/texfiles.tar.gz) from **engine-v2**. The two files total 38,280,700 bytes (36.5 MiB).
2. Transfer the files to the device running TeXKit. Choose **Import files…** in the engine section of TeXKit's settings, on a figure that asks for the engine files, or through the **Import engine files** command, and select both files. File names do not matter.
3. TeXKit checks each file against the pinned size and SHA-256 checksum. Once both files are verified and the engine is ready, it can compile new figures offline.

## Supported output in engine-v2

- pdfTeX produces single-page static figures. Multi-page documents fall outside the supported output.
- Each request runs one compilation pass. Cross-references, shared legends (`legend to name`) and cross-picture positions (`remember picture`) that require another pass remain incomplete.
- External programs and shell escape are unavailable, so TikZ externalization, gnuplot and minted are unsupported.
- Lua is unavailable, including TikZ graph drawing.
- Text and math default to Computer Modern. T1 and TS1 text use Latin Modern. Loading `lmodern` explicitly also selects its other supported faces. Specialized T1 Computer Modern faces such as `cmdh` are unavailable, so TeX may substitute another family.
- `algpseudocode` and `algorithm2e` work inside a `minipage` in a standalone document. The `algorithm` float with `algpseudocode` requires outer paragraph mode, as in an `article` document.

The engine includes `bm`, `booktabs`, `multirow`, `makecell`, `tabularx`, `dcolumn`, `hhline`, `bigstrut`, `bigdelim`, `forest`, `mhchem` and `braket`, the tikzlings animal packages, and circuitikz's romano, legacy and example styles. The `cancel` package is unavailable. Font coverage includes Palatino small caps, Pazo blackboard bold and the retained Latin Modern Type 1 faces at all optical sizes for OT1, T1, TS1 and math. Other Latin Modern encodings fall outside this subset.

Compile time depends on the packages a figure loads. Once the engine is warm, a simple TikZ picture typically compiles in under 0.1 s. Figures that use `forest` or `mhchem` take noticeably longer, about 0.2–0.3 s each, comparable to `circuitikz` or `feynhand` figures. These timings come from desktop browser measurements and will vary with the device.

## Reproduce a release

Use the source for the release you want to reproduce. For `engine-v2`, check out the [`engine-v2` tag](https://github.com/WeMingT/texkit-swiftlatex/tree/engine-v2). You need Docker. The builder uses emsdk 6.0.8 and frozen TeX Live 2025 images pinned by digest in `toolchain.lock.json`. It provides the compiler, Node and TeX inputs.

From the repository root, fetch the pinned inputs, build offline, then run the release checks.

```sh
bash scripts/in-builder.sh -- bash scripts/fetch-sources.sh
bash scripts/in-builder.sh --network none -- bash scripts/build-pdftex.sh all
bash scripts/check-pdftex.sh
cmp build/engine-v2/engine-manifest.json release/engine-manifest.json
bash scripts/in-builder.sh --network none -- python3 scripts/tex-sources.py identity --expect release/tex-sources.json
```

The build writes the runtime assets, manifest and TeX source archive to `build/engine-v2/`. The worker compiles synchronously without Asyncify, the format preloads pgfplots, and the archive of runtime TeX files contains 1,416 members with a font map trimmed to the fonts it includes. See the [engine-v2 reproducibility record](docs/determinism.md#engine-v2-assets) for the reference hashes.

The `engine-v2` build reuses the exact `pdftocairo.js` bytes from `engine-v1`. The fetch and assembly scripts check the converter's size and SHA-256 against the lock file. The converter is 5,630,761 bytes with SHA-256 `3d5a1d4e4da59d45478451ef2c2e4fc5e519b6c9872187ddcd98358f796a26c3`.

To rebuild the converter from source, use the pins and build instructions at the [`engine-v1` tag](https://github.com/WeMingT/texkit-swiftlatex/tree/engine-v1#build). After fetching the pinned sources there, run `bash scripts/build-pdftocairo.sh`. It builds Poppler's pdftocairo for WebAssembly, strips debug and producer metadata with `wasm-opt --strip-debug --strip-producers`, and embeds the WebAssembly in `build/out/pdftocairo.stripped.js`. Compare that file with the checksum above. The [converter reproducibility record](docs/determinism.md#pdftocairo-checkout-path-independence--2026-09-01) records three clean builds from different checkout paths and the SVG parity checks. The [`engine-v1` build instructions](https://github.com/WeMingT/texkit-swiftlatex/tree/engine-v1#build) also cover the other engine assets.

## Release verification

- **Worker protocol.** The 64-case suite checks initialization, request validation, file handling, repeated compilations and runtime faults. [Worker protocol](docs/pdftex-worker-protocol.md)
- **Rendering.** The 68-case corpus checks page counts, PDF bytes, fonts, references and SVG structure, as well as error handling and warm compilation. [Corpus checks](docs/corpus-gate.md)
- **Reproducibility.** Independent format builds must match byte for byte. The reproducibility record compares release outputs built from two checkout paths. [Reproducibility record](docs/determinism.md#engine-v2-assets)
- **Artifacts.** Release checks scan asset content and metadata, including decoded WebAssembly, audit licenses, and enforce a 50 MiB budget for the four runtime assets. The separate TeX source archive has its own coverage and identity checks. [Release checks](scripts/check-pdftex.sh) · [TeX source distribution](docs/determinism.md#tex-source-distribution)

## Contributing

Open an [issue](https://github.com/WeMingT/texkit-swiftlatex/issues) to report a bug or propose a patch. For rendering bugs, include the engine release, a small TeX example, and the output you expected.

## License

The repository is licensed under the [GNU Affero General Public License v3.0](LICENSE). The releases include SwiftLaTeX (AGPL-3.0), Poppler (GPL-2.0-or-later) and TeX Live 2025 files, most of which are under the LPPL. See the [third-party notices](THIRD-PARTY-NOTICES.md) and the notices attached to each release for component terms and exceptions.
