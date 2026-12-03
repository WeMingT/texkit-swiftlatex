#!/usr/bin/env bash
# Materialize the pinned upstream source trees and font inputs into src/ on a fresh
# clone (src/ is gitignored by design — trees are re-fetched, not versioned).
# Run this before scripts/build-pdftocairo.sh, scripts/build-worker.sh or
# scripts/build-fmt.sh: they all read their sources from src/.
#
# Pins — single source of truth: toolchain.lock.json (read below via pin()):
#   swiftlatex  swiftlatexCommit
#   poppler     popplerCommit (tag poppler-24.03.0)
#   cairo       cairoCommit
#   freetype    freetypeCommit
#   pixman      pixmanCommit
#   fontconfig  fontconfigVersion + fontconfigTarballSha256 (release tarball, no .git)
#   texlive-source texliveSourceCommit (TeX Live 2025 engine sources)
#   siglum      siglumCommit (multi-program WebAssembly build recipe)
#   expat       expatVersion + expatTarballSha256
#   noto-cjk    notoCjkTag + notoCjkFiles (eight single-region OTF files)
#   unihan      unihanVersion + unihanZipSha256
#
# NOT fetched: pangoCairoWasmCommit — src/pango-cairo-wasm is an
# evidence-only tree from the pdftocairo provenance analysis (see
# docs/decision-2026-08-30-pdftocairo-wrapper.md); no build reads it.
#
# Recipes mirror the clones this branch actually built from:
#   - SwiftLaTeX: full clone (github.com), detached checkout at the pin
#   - gitlab.freedesktop.org trees: depth-1 clone of the default branch,
#     then `git fetch --depth 1 origin <pin>` + detached checkout (exactly
#     what the working clones' FETCH_HEAD records; poppler was cloned with
#     --branch poppler-24.03.0 — same tree either way, kept as-is)
#   - fontconfig: freedesktop.org release tarball, sha256-gated
# Existing Git and extracted trees are never reset automatically. Restored
# downloads can be repaired explicitly, using the original content pins.
# Usage: scripts/fetch-sources.sh [--repair-downloads]

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
source "$ROOT/scripts/retry.sh"
SRC=$ROOT/src
LOCK=$ROOT/toolchain.lock.json

# Only exact pinned destinations are writable. Check glob matches before any
# transfer so a cache cannot supply extra files or recursively archived trees.
check_download_paths() {
  python3 - "$ROOT" "$LOCK" "$@" <<'PY'
import json
from pathlib import Path
import stat
import sys
root, lock = Path(sys.argv[1]), json.load(open(sys.argv[2]))
inventory = {}
for name in ('fontconfig', 'expat', 'gperf'):
    inventory[f"src/.downloads/{name}-{lock[name+'Version']}.tar.gz"] = (lock[name+'TarballSha256'], lock.get(name+'TarballBytes'))
for name, sha in lock['notoCjkFiles'].items():
    inventory['src/noto-cjk/' + Path(name).name] = (sha, None)
inventory['src/noto-cjk/LICENSE'] = (lock['notoCjkLicenseSha256'], None)
inventory['src/unihan/Unihan.zip'] = (lock['unihanZipSha256'], None)
for version in ('engineV1', 'engineV2'):
    prefix = 'src/engine-v' + version[-1] + '/'
    inventory.update({prefix + name: (item['sha256'], item['bytes']) for name, item in lock[version+'Assets'].items()})
inventory['src/engine-v2/engine-manifest.json'] = (lock['engineV2ManifestSha256'], None)
def checked(path, sha=None):
    relative = str(path.relative_to(root))
    if relative not in inventory or (sha is not None and sha != inventory[relative][0]):
        raise ValueError('download destination is outside the pinned inventory')
    for parent in (path, *path.parents):
        if parent.is_symlink():
            raise ValueError('symbolic link in download path')
        if parent != path and parent.exists() and not parent.is_dir():
            raise ValueError('download parent is not a directory')
    if path.exists() and not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError('download destination is not a regular file')
    return inventory[relative][1]
if len(sys.argv) == 5:
    size = checked(Path(sys.argv[3]), sys.argv[4])
    print('-' if size is None else size)
else:
    for pattern in ('src/.downloads/fontconfig-*.tar.gz', 'src/.downloads/expat-*.tar.gz',
                    'src/.downloads/gperf-*.tar.gz', 'src/noto-cjk/*.otf', 'src/noto-cjk/LICENSE',
                    'src/unihan/Unihan.zip', 'src/engine-v1/*', 'src/engine-v2/*'):
        for path in root.glob(pattern):
            checked(path)
PY
}

pin() { # pin <field> — read a pin from toolchain.lock.json
  python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' \
    "$LOCK" "$1"
}

die() { echo "ERROR: $*" >&2; exit 1; }

# If src/<name> exists as a git checkout: skip when HEAD == <pin>, else die.
# Returns 1 (fetch needed) only when the tree is absent.
tree_at_pin() { # tree_at_pin <name> <pin>
  local dir=$SRC/$1 pin=$2 head
  if [ -d "$dir/.git" ]; then
    head=$(git -C "$dir" rev-parse HEAD) || die "cannot read HEAD in src/$1"
    if [ "$head" = "$pin" ]; then
      echo "[skip] $1 @ $pin"
      return 0
    fi
    die "src/$1 is at $head but the pin is $pin — not auto-resetting; inspect the tree or delete src/$1 to re-fetch"
  fi
  if [ -e "$dir" ]; then
    die "src/$1 exists but has no .git (expected a git checkout)"
  fi
  return 1
}

verify_pin() { # verify_pin <name> <pin>
  local head
  head=$(git -C "$SRC/$1" rev-parse HEAD)
  [ "$head" = "$2" ] || die "src/$1 fetched to $head, expected $2"
  echo "[ok] $1 @ $head"
}

fetch_git() { # fetch_git <name> <url> <pin> [clone-args...]
  local name=$1 url=$2 pin=$3 started=$SECONDS
  shift 3
  if ! tree_at_pin "$name" "$pin"; then
    echo "[fetch] $name @ $pin  $url"
    retry_command --cleanup "$SRC/$name" -- git clone "$@" "$url" "$SRC/$name"
    # A depth-1 clone of the default branch does not contain historical pins.
    if [ "${1:-}" = "--depth" ]; then
      retry_command -- git -C "$SRC/$name" fetch --depth 1 origin "$pin"
    fi
    git -C "$SRC/$name" checkout --detach "$pin"
    verify_pin "$name" "$pin"
  fi
  # Checkout order must not make committed generated files appear stale.
  python3 - "$SRC/$name" <<'PY'
import os
from pathlib import Path
import subprocess
import sys
root = Path(sys.argv[1])
timestamp = int(subprocess.check_output(
    ["git", "-C", str(root), "log", "-1", "--format=%ct"])) * 1_000_000_000
paths = subprocess.check_output(["git", "-C", str(root), "ls-files", "-z"])
for name in paths.split(b"\0"):
    if name:
        path = root / os.fsdecode(name)
        os.utime(path, ns=(path.lstat().st_atime_ns, timestamp), follow_symlinks=False)
PY
  GIT_SECONDS=$((${GIT_SECONDS:-0}+SECONDS-started))
}

fetch_fontconfig() {
  local version=$(pin fontconfigVersion)
  local sha256=$(pin fontconfigTarballSha256)
  local url=https://www.freedesktop.org/software/fontconfig/release/fontconfig-$version.tar.gz
  local dir=$SRC/fontconfig
  local tarball=$SRC/.downloads/fontconfig-$version.tar.gz
  fetch_verified_file "fontconfig-$version.tar.gz" "$url" "$sha256" "$tarball"
  [[ ! -L "$dir" ]] || die "fontconfig is a symbolic link"
  if [ -d "$dir" ] && [ -n "$(ls -A "$dir")" ]; then
    [[ "${REPAIR_DOWNLOADS:-false}" == false ]] || die "fontconfig extracted tree already exists; refusing unverified content"
    echo "[skip] fontconfig (existing tree retained; release archive verified)"
    return 0
  fi
  [ ! -e "$dir" ] || [ -d "$dir" ] || die "fontconfig is not a directory"
  tar -C "$TMP" -xzf "$tarball"
  rmdir "$dir" 2>/dev/null || true   # only removes an empty leftover dir
  mv "$TMP/fontconfig-$version" "$dir"
  echo "[ok] fontconfig $version (sha256 verified)"
}

# Verify before replacing, including when a restored file needs repair.
fetch_verified_file() { # fetch_verified_file <label> <url> <sha256> <destination>
  local label=$1 url=$2 sha256=$3 destination=$4 actual started=$SECONDS expected_bytes
  expected_bytes=$(check_download_paths "$destination" "$sha256") || return 1
  if [ -f "$destination" ]; then
    actual=$(sha256sum "$destination" | cut -d' ' -f1)
    if [[ "$actual" == "$sha256" ]] && { [[ "$expected_bytes" == - ]] || [[ "$(wc -c < "$destination")" == "$expected_bytes" ]]; }; then
      echo "[skip] $label (sha256 verified; $((SECONDS-started))s)"
      DOWNLOAD_SECONDS=$((${DOWNLOAD_SECONDS:-0}+SECONDS-started))
      return 0
    fi
    [[ "${REPAIR_DOWNLOADS:-false}" == true ]] || die "$label checksum or byte count mismatch: expected $sha256, got $actual"
    echo "[repair] $label (restored checksum or byte count differs)"
  fi
  echo "[fetch] $label  $url"
  curl -fSL --retry 5 --retry-all-errors --speed-limit 2048 --speed-time 45 -o "$TMP/download" "$url" || return 1
  echo "$sha256  $TMP/download" | sha256sum -c - || return 1
  [[ "$expected_bytes" == - || "$(wc -c < "$TMP/download")" == "$expected_bytes" ]] || die "$label byte count mismatch"
  check_download_paths "$destination" "$sha256" >/dev/null || return 1
  mkdir -p "$(dirname "$destination")" || return 1
  PENDING_DOWNLOAD=$(mktemp "$(dirname "$destination")/.download.XXXXXX") || return 1
  cp "$TMP/download" "$PENDING_DOWNLOAD" || return 1
  echo "$sha256  $PENDING_DOWNLOAD" | sha256sum -c - || return 1
  mv -T "$PENDING_DOWNLOAD" "$destination" || return 1
  PENDING_DOWNLOAD=
  echo "[ok] $label (sha256 verified; $((SECONDS-started))s)"
  DOWNLOAD_SECONDS=$((${DOWNLOAD_SECONDS:-0}+SECONDS-started))
}

fetch_expat() {
  local version tarball dir
  version=$(pin expatVersion)
  tarball=$SRC/.downloads/expat-$version.tar.gz
  dir=$SRC/expat-$version
  fetch_verified_file "expat-$version.tar.gz" "$(pin expatUrl)" \
    "$(pin expatTarballSha256)" "$tarball"
  if [ -d "$dir" ] && [ -n "$(ls -A "$dir")" ]; then
    echo "[skip] expat $version (verified release archive retained)"
    return 0
  fi
  tar -C "$TMP" -xzf "$tarball"
  rmdir "$dir" 2>/dev/null || true
  mv "$TMP/expat-$version" "$dir"
  echo "[ok] expat $version (extracted verified release archive)"
}

fetch_cjk_inputs() {
  local path sha256 base
  base=$(pin notoCjkUrl)
  while IFS=$'\t' read -r path sha256; do
    fetch_verified_file "noto-cjk/${path##*/}" "$base$path" "$sha256" \
      "$SRC/noto-cjk/${path##*/}"
  done < <(python3 - "$LOCK" <<'PY'
import json, sys
for path, sha256 in json.load(open(sys.argv[1]))['notoCjkFiles'].items():
    print(path + '\t' + sha256)
PY
  )
  fetch_verified_file "noto-cjk/LICENSE" "${base}LICENSE" "$(pin notoCjkLicenseSha256)" \
    "$SRC/noto-cjk/LICENSE"
  fetch_verified_file "Unihan $(pin unihanVersion)" "$(pin unihanUrl)" \
    "$(pin unihanZipSha256)" "$SRC/unihan/Unihan.zip"
}

fetch_gperf() {
  local version tarball dir bytes
  version=$(pin gperfVersion)
  tarball=$SRC/.downloads/gperf-$version.tar.gz
  dir=$SRC/gperf-$version
  fetch_verified_file "gperf-$version.tar.gz" "$(pin gperfUrl)" \
    "$(pin gperfTarballSha256)" "$tarball"
  bytes=$(wc -c < "$tarball")
  [ "$bytes" -eq "$(pin gperfTarballBytes)" ] || die "gperf archive byte count mismatch"
  if [ -d "$dir" ] && [ -n "$(ls -A "$dir")" ]; then
    echo "[skip] gperf $version (verified release archive retained)"
    return 0
  fi
  tar -C "$TMP" -xzf "$tarball"
  rmdir "$dir" 2>/dev/null || true
  mv "$TMP/gperf-$version" "$dir"
  echo "[ok] gperf $version (extracted verified release archive)"
}

fetch_engine_v1() {
  local name sha256 bytes destination actual
  while IFS=$'\t' read -r name sha256 bytes; do
    destination=$SRC/engine-v1/$name
    fetch_verified_file "engine-v1/$name" "$(pin engineV1BaseUrl)$name" "$sha256" "$destination"
    actual=$(wc -c < "$destination")
    [ "$actual" -eq "$bytes" ] || die "engine-v1/$name byte count mismatch: expected $bytes, got $actual"
  done < <(python3 - "$LOCK" <<'PYCODE'
import json, sys
for name, asset in json.load(open(sys.argv[1]))['engineV1Assets'].items():
    print(f"{name}\t{asset['sha256']}\t{asset['bytes']}")
PYCODE
  )
  python3 - "$LOCK" "$SRC/engine-v1/engine-manifest.json" <<'PYCODE'
import json, sys
lock, manifest = (json.load(open(path)) for path in sys.argv[1:])
assert manifest['fingerprint'] == lock['engineV1Fingerprint'], 'engine-v1 fingerprint mismatch'
assets = {asset['name']: asset for asset in manifest['assets']}
for name in ('texfiles.tar.gz', 'pdftocairo.js'):
    for field in ('sha256', 'bytes'):
        assert assets[name][field] == lock['engineV1Assets'][name][field], f'engine-v1 {name} {field} mismatch'
PYCODE
}

fetch_engine_v2() {
  local name sha256 bytes destination actual
  fetch_verified_file "engine-v2/engine-manifest.json" "$(pin engineV2BaseUrl)engine-manifest.json" \
    "$(pin engineV2ManifestSha256)" "$SRC/engine-v2/engine-manifest.json"
  while IFS=$'\t' read -r name sha256 bytes; do
    destination=$SRC/engine-v2/$name
    fetch_verified_file "engine-v2/$name" "$(pin engineV2BaseUrl)$name" "$sha256" "$destination"
    actual=$(wc -c < "$destination")
    [ "$actual" -eq "$bytes" ] || die "engine-v2/$name byte count mismatch"
  done < <(python3 - "$LOCK" <<'PYCODE'
import json, sys
for name, asset in json.load(open(sys.argv[1]))['engineV2Assets'].items():
    print(f"{name}\t{asset['sha256']}\t{asset['bytes']}")
PYCODE
  )
  python3 "$ROOT/tests/xetex/test_core_inputs.py" --verify-engine-v2
}

main() (
set -euo pipefail
REPAIR_DOWNLOADS=false
case "$#:${1:-}" in
  0:) ;;
  1:--repair-downloads) REPAIR_DOWNLOADS=true ;;
  *) die "Usage: fetch-sources.sh [--repair-downloads]" ;;
esac
TMP=$(mktemp -d)
PENDING_DOWNLOAD=
trap '[[ -z "$PENDING_DOWNLOAD" ]] || rm -f -- "$PENDING_DOWNLOAD"; rm -rf -- "$TMP"' EXIT
mkdir -p "$SRC"
if [[ "$REPAIR_DOWNLOADS" == true ]]; then check_download_paths; fi
GIT_SECONDS=0
DOWNLOAD_SECONDS=0

fetch_git swiftlatex https://github.com/SwiftLaTeX/SwiftLaTeX.git \
  "$(pin swiftlatexCommit)"
fetch_git poppler https://gitlab.freedesktop.org/poppler/poppler.git \
  "$(pin popplerCommit)" --depth 1 --branch poppler-24.03.0
fetch_git cairo https://gitlab.freedesktop.org/cairo/cairo.git \
  "$(pin cairoCommit)" --depth 1
fetch_git freetype https://gitlab.freedesktop.org/freetype/freetype.git \
  "$(pin freetypeCommit)" --depth 1
fetch_git pixman https://gitlab.freedesktop.org/pixman/pixman.git \
  "$(pin pixmanCommit)" --depth 1
fetch_fontconfig

fetch_git texlive-source "$(pin texliveSourceUrl)" \
  "$(pin texliveSourceCommit)" --depth 1
python3 - "$SRC/texlive-source" <<'PY'
from pathlib import Path
import sys
root = Path(sys.argv[1])
assert '#define XETEX_VERSION "0.999997"' in (root / 'texk/web2c/xetexdir/xetex_version.h').read_text(), 'unexpected XeTeX version'
assert 'AC_INIT([dvipdfm-x (TeX Live)], [20250410]' in (root / 'texk/dvipdfm-x/configure.ac').read_text(), 'unexpected xdvipdfmx version'
PY
fetch_git siglum "$(pin siglumUrl)" "$(pin siglumCommit)" --depth 1
echo "[timing] Git verification and fetch: ${GIT_SECONDS}s"
fetch_expat
fetch_gperf
fetch_cjk_inputs
fetch_engine_v1
fetch_engine_v2

tex_args=()
[[ "$REPAIR_DOWNLOADS" == false ]] || tex_args=(--repair-downloads)
python3 "$ROOT/scripts/tex-sources.py" fetch "${tex_args[@]}"
echo "[timing] Shell download verification and fetch: ${DOWNLOAD_SECONDS}s"
ports_started=$SECONDS
[[ "${EM_CACHE:-}" == "$ROOT/build/em-cache" && "$EM_CACHE" == /* ]] || die "EM_CACHE must be the absolute checkout cache"
printf 'port prefetch EM_CACHE=%s\n' "$EM_CACHE"
# Initialize a fresh sysroot before ports write their pkg-config files.
printf '' | emcc -x c -c - -o "$TMP/cache-bootstrap.o"
embuilder build zlib libpng
[ -n "$(ls -A "$EM_CACHE")" ] || die "port cache is empty"
echo "ALL SOURCES READY"
echo "[timing] Port provisioning: $((SECONDS-ports_started))s"
)

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi
