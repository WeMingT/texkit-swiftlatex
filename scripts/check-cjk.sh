#!/usr/bin/env bash
# Orchestrate checks on the host; run every gate in the offline toolchain.
set -euo pipefail
ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
cd "$ROOT"
mount_path=/src/texkit-swiftlatex
derivation=reuse
level=L2
usage() { echo 'Usage: check-cjk.sh [--mount PATH] [--derivation reuse|require-reuse|full] [--level L0|L1|L2]' >&2; exit 1; }
while (($#)); do
  case "$1" in
    --mount) (($# >= 2)) || usage; mount_path=$2; shift 2 ;;
    --derivation) (($# >= 2)) || usage; derivation=$2; shift 2 ;;
    --level) (($# >= 2)) || usage; level=$2; shift 2 ;;
    *) usage ;;
  esac
done
case "$derivation" in reuse|require-reuse|full) ;; *) usage ;; esac
case "$level" in L0|L1|L2) ;; *) usage ;; esac
derive_args=()
[[ $derivation == full ]] || derive_args=("--$derivation")
run() {
  printf '[gate] %s\n' "$*"
  bash scripts/in-builder.sh --mount "$mount_path" --network none -- "$@"
}
for path in build/xetex/xetex.js build/xetex/xetex.wasm build/xetex/xelatex.fmt \
  build/cjk/xetex.worker.js build/cjk/xetex.wasm build/cjk/xelatex.fmt.gz \
  build/cjk/texfiles-xetex.tar.gz build/cjk/fonts-zh-hans.tar.gz \
  build/cjk/fonts-zh-hant.tar.gz build/cjk/fonts-ja.tar.gz build/cjk/fonts-ko.tar.gz; do
  [[ -f "$path" && -r "$path" ]] || { echo "required built input is missing: $path" >&2; exit 1; }
done
printf '[gate] python3 tests/build/test_in_builder_ownership.py\n'
python3 tests/build/test_in_builder_ownership.py
printf '[gate] python3 tests/build/test_path_variant.py\n'
python3 tests/build/test_path_variant.py
run python3 tests/xetex/test_core_inputs.py
run python3 tests/xetex/test_core_inputs.py --verify-engine-v2
run python3 tests/xetex/test_core_inputs.py --verify-case-inventory
run python3 scripts/check-font-redirect.py
run node scripts/check-fmt-preload.mjs --xetex build/xetex/xelatex-fmt-1.meta.json build/xetex/xelatex-fmt-source.ltx
run node scripts/check-fmt-preload.mjs --xetex build/xetex/xelatex-fmt-2.meta.json build/xetex/xelatex-fmt-source.ltx
run node tests/xetex/version.mjs
run python3 tests/xetex/test_subset.py
run python3 tests/xetex/test_scan_artifacts.py
run python3 tests/pdftex/test_scan_artifacts.py
run node tests/xetex/test_jamo.mjs
run python3 scripts/scan-artifacts.py \
  --external-wasm build/cjk/xetex.worker.js build/cjk/xetex.wasm \
  --external-wasm build/xetex/xetex.js build/xetex/xetex.wasm \
  build/xetex/xetex.js build/xetex/xetex.wasm build/xetex/xelatex.fmt \
  src/engine-v2/pdftocairo.js \
  build/cjk/xetex.worker.js build/cjk/xetex.wasm build/cjk/xelatex.fmt.gz \
  build/cjk/texfiles-xetex.tar.gz build/cjk/fonts-zh-hans.tar.gz \
  build/cjk/fonts-zh-hant.tar.gz build/cjk/fonts-ja.tar.gz build/cjk/fonts-ko.tar.gz
run node scripts/make-cjk-manifest.mjs --self-test
run node scripts/make-cjk-manifest.mjs
run python3 tests/build/test_fetch_retry.py
run python3 tests/build/test_fetch_cache_mode.py
run python3 tests/build/test_build_resources.py
run python3 tests/build/test_build_stamp.py
run python3 scripts/test-tex-sources.py
# Local CLI fixtures set CI flags explicitly in their refusal tests.
run env -u CI -u GITHUB_ACTIONS node --test tests/xetex/test_derive_reuse.mjs \
  tests/xetex/test_matrix_shards.mjs tests/xetex/test_matrix_judge.mjs \
  tests/xetex/test_matrix_cache.mjs tests/xetex/test_smoke_subset.mjs
run node tests/xetex/smoke-subset.mjs --check
if [[ "$level" == L0 ]]; then exit 0; fi
if [[ "$level" == L1 ]]; then
  run rm -rf -- build/xetex/smoke-matrix build/xetex/smoke-worker build/xetex/smoke-native
  matrix_cache_mount=()
  matrix_cache_args=()
  if [[ "${CI:-}" != true && "${GITHUB_ACTIONS:-}" != true && -n "${TEXKIT_CACHE_DIR:-}" ]]; then
    matrix_cache_mount=(--cache "$TEXKIT_CACHE_DIR")
    matrix_cache_args=(--cache /var/cache/texkit/matrix)
  fi
  smoke_matrix() {
    printf '[gate] %s\n' "$*"
    bash scripts/in-builder.sh --mount "$mount_path" --network none "${matrix_cache_mount[@]}" -- \
      node tests/xetex/matrix.mjs --only-file tests/xetex/smoke-cases.json "${matrix_cache_args[@]}" "$@"
  }
  smoke_matrix --engine session --reset A --out build/xetex/smoke-matrix
  run node tests/xetex/delivery-check.mjs build/xetex/smoke-matrix
  smoke_matrix --engine worker --out build/xetex/smoke-worker --compare-session build/xetex/smoke-matrix
  native_image=builder
  if [[ -f docker/native.Dockerfile ]]; then native_image=native; fi
  bash scripts/in-builder.sh --mount "$mount_path" --network none --image "$native_image" -- \
    node tests/xetex/native-compare.mjs --stage native --only-file tests/xetex/smoke-cases.json \
    --matrix-out build/xetex/smoke-matrix --out build/xetex/smoke-native
  run node tests/xetex/native-compare.mjs --stage compare --only-file tests/xetex/smoke-cases.json \
    --matrix-out build/xetex/smoke-matrix --out build/xetex/smoke-native
  exit 0
fi
run node tests/xetex/smoke.mjs
run python3 tests/xetex/test_inspect.py
run node tests/xetex/fallback.mjs
run node scripts/derive-xetex-closure.mjs "${derive_args[@]}"
run git diff --exit-code -- closure/
run node --expose-gc tests/xetex/lifecycle.mjs
run node --input-type=module -e '
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const summary = JSON.parse(readFileSync("build/xetex/lifecycle-out/summary.json", "utf8"));
assert.equal(summary.splitInstances, true);
assert.ok(["A", "B"].includes(summary.selected));
assert.deepEqual(summary.records.map(r => r.reset), ["A", "B"]);
for (const record of summary.records) {
  const expected = ["lc-determinism", "lc-50-runs", "lc-error-recovery", "vis-addpack",
    "vis-aba", "vis-unmounted", "lc-memory-cap"];
  if (record.reset === "A") expected.unshift("lc-stack-restore");
  assert.deepEqual(record.checks.map(c => c.id), expected);
  assert.ok(record.checks.every(c => c.passed || (record.reset === "B" && c.id === "lc-50-runs")),
    `${record.reset}: non-exempt lifecycle failure`);
  assert.ok(record.failures.every(f => record.reset === "B" && f.id === "lc-50-runs"));
}
console.log("PASS lifecycle JSON: A all; B all checks except lc-50-runs");'
run node --expose-gc tests/xetex/worker.mjs
run node tests/xetex/matrix.mjs --engine session --reset A --out build/xetex/matrix-out
run node tests/xetex/delivery-check.mjs build/xetex/matrix-out
run node tests/xetex/matrix.mjs --engine worker --out build/cjk/matrix-worker \
  --compare-session build/xetex/matrix-out
run rm -rf -- build/xetex/native-out
native_image=builder
if [[ -f docker/native.Dockerfile ]]; then native_image=native; fi
bash scripts/in-builder.sh --mount "$mount_path" --network none --image "$native_image" -- \
  node tests/xetex/native-compare.mjs --stage native
run node tests/xetex/native-compare.mjs --stage compare
run python3 scripts/audit-licenses.py --self-test
run python3 scripts/audit-licenses.py --xetex --check
