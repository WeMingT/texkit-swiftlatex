#!/usr/bin/env bash
# Run inside the pinned builder; fetch sources before the offline build.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
stamp() { python3 scripts/build-stamp.py "$@"; }

invalidate_stamp() {
  python3 - "$ROOT" "$1" <<'PY'
from pathlib import Path
import sys
root, name = Path(sys.argv[1]), sys.argv[2]
path = root / 'build/stamps' / (name + '.json')
if any(parent.is_symlink() for parent in [path, *path.parents]):
    sys.exit('symbolic link in stage stamp path')
path.unlink(missing_ok=True)
PY
}

stage() {
  local name=$1
  shift
  python3 - "$ROOT" <<'PY'
from pathlib import Path
import sys
root = Path(sys.argv[1])
for relative in ['build', 'build/stamps', 'build/cjk', 'build/xetex',
                 'build/xetex/native', 'build/xetex/wasm', 'build/xetex/icu-trim',
                 'build/xetex/fonts', 'build/xetex/map-sources', 'build/xetex/texmf-view']:
    path = root / relative
    if path.is_symlink() or (path.exists() and not path.is_dir()):
        sys.exit('invalid generated directory: ' + relative)
PY
  if [[ "${TEXKIT_REBUILD:-0}" != 1 ]] && stamp current "$name"; then
    printf '[skip] %s (stamp current)\n' "$name"
    return
  fi
  invalidate_stamp "$name"
  timed "$name" "$@"
  stamp write "$name"
}

build_engine() {
  # A stale stage must not reuse configured Makefiles or compiled objects.
  # The separately preseeded Emscripten cache remains available.
  rm -rf -- build/xetex/native build/xetex/wasm build/xetex/icu-trim
  rm -f -- build/xetex/xetex.js build/xetex/xetex.wasm
  bash scripts/build-xetex.sh host deps icu-trim tex link
  node tests/xetex/version.mjs
  python3 scripts/scan-artifacts.py \
    --external-wasm build/xetex/xetex.js build/xetex/xetex.wasm \
    build/xetex/xetex.js build/xetex/xetex.wasm
}

timed() {
  local stage=$1
  shift
  local TIMEFORMAT="[time] $stage real=%R user=%U sys=%S"
  time "$@"
}

build_fonts() {
  font_compare_root=$(mktemp -d "$ROOT/build/xetex/font-compare.XXXXXX")
  trap 'rm -rf -- "$font_compare_root"' EXIT
  python3 scripts/subset-cjk-fonts.py
  cp -R build/cjk/fonts-*.tar.gz "$font_compare_root/"
  cp -R build/xetex/fonts/. "$font_compare_root/"
  python3 scripts/subset-cjk-fonts.py
  python3 - "$font_compare_root" "$ROOT/build/xetex/fonts" <<'PY'
from pathlib import Path
import sys
first, second = map(Path, sys.argv[1:])
names = sorted(path.relative_to(first) for path in first.rglob("*.otf"))
other = sorted(path.relative_to(second) for path in second.rglob("*.otf"))
assert names == other and len(names) == 8, "font output set changed"
for name in names:
    assert (first / name).read_bytes() == (second / name).read_bytes(), f"font builds differ: {name}"
print("PASS font double build: 8 identical OTF files")
archives = sorted(first.glob("fonts-*.tar.gz"))
assert len(archives) == 4, "expected four font archives"
for path in archives:
    assert path.read_bytes() == (second.parents[1] / "cjk" / path.name).read_bytes(), path.name
print("PASS font archive double build: 4 identical language packages")
PY
  python3 scripts/scan-artifacts.py build/cjk/fonts-*.tar.gz
  rm -rf -- "$font_compare_root"
  trap - EXIT
}

build_fmt() {
  # A valid view stamp can describe the derived, trimmed view. Formats
  # always compile against the installed pristine view instead.
  invalidate_stamp view
  node tests/xetex/texmf-view.mjs
  stamp write view
  local preload
  preload=$(node --input-type=module -e '
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const options = JSON.parse(readFileSync("config/xetex/fmt-options.json", "utf8"));
assert.deepEqual(Object.keys(options), ["preload"]);
assert.equal(typeof options.preload, "boolean");
console.log(options.preload);')
  local -a fmt_args=()
  [[ "$preload" == false ]] || { echo "CJK format cannot preload packages or libraries" >&2; return 1; }
  fmt_args+=(--font-redirect-only)
  node scripts/build-xetex-fmt.mjs "${fmt_args[@]}"
}

build_assets() {
  # Restore independent font outputs before validating a derived view,
  # whose complete input record includes the language packages.
  stage fonts build_fonts
  stage view node tests/xetex/texmf-view.mjs
  stage fmt build_fmt
  local -a derive_args=()
  if [[ "${1:-assets}" == all && "${TEXKIT_REBUILD:-0}" != 1 && "${CI:-}" != true && "${GITHUB_ACTIONS:-}" != true ]]; then
    derive_args=(--reuse)
  fi
  timed closure node scripts/derive-xetex-closure.mjs "${derive_args[@]}"
  timed map-check python3 tests/xetex/test_core_inputs.py --verify-generated-map
  timed closure-pack sh scripts/pack-xetex-closure.sh
  timed worker node scripts/build-xetex-worker.mjs
  timed artifact-scan python3 scripts/scan-artifacts.py \
    --external-wasm build/cjk/xetex.worker.js build/cjk/xetex.wasm \
    build/cjk/xetex.worker.js build/cjk/xetex.wasm build/xetex/xelatex.fmt \
    build/cjk/xelatex.fmt.gz build/cjk/texfiles-xetex.tar.gz build/cjk/fonts-*.tar.gz \
    src/engine-v2/pdftocairo.js
}

path_variant() {
  export TEXKIT_REBUILD=1
  build_engine
  timed view node tests/xetex/texmf-view.mjs
  build_fonts
  build_fmt
  timed map python3 tests/xetex/test_core_inputs.py --apply-generated-map --write-map-report
  timed closure-pack sh scripts/pack-xetex-closure.sh
  timed worker node scripts/build-xetex-worker.mjs
  timed manifest node scripts/make-cjk-manifest.mjs
}

case "${1:-all}" in
  engine) stage engine build_engine ;;
  assets) build_assets ;;
  all) stage engine build_engine; build_assets all; timed manifest node scripts/make-cjk-manifest.mjs ;;
  path-variant) path_variant ;;
  *)
    echo "Usage: build-cjk.sh [engine|assets|all|path-variant]" >&2
    exit 1
    ;;
esac
