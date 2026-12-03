#!/usr/bin/env bash
# Build the pinned XeTeX toolchain in an independent output directory.
# Usage: build-xetex.sh [host deps icu-trim tex link ...]
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC=$ROOT/src
BUILD=$ROOT/build/xetex
NATIVE=$BUILD/native/texlive
WASM=$BUILD/wasm/texlive
JOBS=$(python3 "$ROOT/scripts/build-resources.py" limit compile "${XETEX_JOBS:-auto}")
WRAPPER=$ROOT/patches/xetex/siglum/emcc_wrapper.py
XETEX_BUILD_TRIPLE=$(bash "$SRC/texlive-source/build-aux/config.guess")
PREFIX_MAP="-ffile-prefix-map=$ROOT/="
source "${EMSDK:-$HOME/emsdk}/emsdk_env.sh" >/dev/null 2>&1
GPERF_PREFIX=$BUILD/native/gperf
export PATH="$GPERF_PREFIX/bin:$PATH"
mkdir -p "$BUILD/logs"

configure_texlive() {
  local destination=$1 compiler=$2 optimization=$3
  local cxx=g++
  local command=() cross=()
  if [[ "$compiler" == *emcc* ]]; then
    cxx=$(wasm_compiler em++)
    command=(emconfigure)
    optimization="$optimization $PREFIX_MAP"
    cross=(--host=wasm32-unknown-emscripten
      "--build=$XETEX_BUILD_TRIPLE")
  fi
  mkdir -p "$destination"
  if [ ! -f "$destination/Makefile" ]; then
    (cd "$destination" && "${command[@]}" "$SRC/texlive-source/configure" \
      "${cross[@]}" \
      --prefix="$destination/prefix" --enable-dump-share --enable-static \
      --enable-freetype2 --disable-shared --disable-multiplatform \
      --disable-native-texlive-build --disable-all-pkgs --without-x \
      --without-system-cairo --without-system-gmp --without-system-graphite2 \
      --without-system-harfbuzz --without-system-libgs --without-system-libpaper \
      --without-system-mpfr --without-system-pixman --without-system-poppler \
      --without-system-xpdf --without-system-icu --without-system-fontconfig \
      --without-system-freetype2 --without-system-libpng --without-system-zlib \
      --without-system-zziplib --enable-cxx-runtime-hack=yes \
      --enable-arm-neon=no --enable-powerpc-vsx=no \
      CC="$compiler" CXX="$cxx" AR="${XETEX_AR:-ar}" RANLIB="${XETEX_RANLIB:-ranlib}" \
      CFLAGS="$optimization -I$destination/libs/icu/include -I$SRC/fontconfig" \
      CPPFLAGS="$optimization -I$destination/libs/icu/include -I$SRC/fontconfig" \
      CXXFLAGS="$optimization -I$destination/libs/icu/include -I$SRC/fontconfig" \
      ac_cv_func_getwd=no ax_cv_c_float_words_bigendian=no ac_cv_namespace_ok=yes)
  fi
  if [[ "$compiler" == *emcc* ]]; then
    # Configure the applets, linked libraries and upstream prerequisites.
    # pplib satisfies build prerequisites; stage_link omits it. The full
    # recursion also configures unrelated native LuaJIT helpers for wasm32.
    make -C "$destination" recurse
    make -C "$destination/libs" recurse \
      CONF_SUBDIRS="zlib libpng freetype2 graphite2 teckit icu harfbuzz pplib"
    make -C "$destination/texk" recurse CONF_SUBDIRS="web2c dvipdfm-x"
  else
    # Configure the native tools without building upstream manuals.
    make -C "$destination" recurse
    make -j"$JOBS" -C "$destination/libs"
    make -j"$JOBS" -C "$destination/texk"
  fi
}

wasm_compiler() {
  local compiler=$1 tool
  local replacements=("$NATIVE/libs/icu/icu-build/bin/icupkg"
    "$NATIVE/libs/icu/icu-build/bin/pkgdata"
    "$NATIVE/libs/freetype2/ft-build/apinames")
  for tool in tangle tangleboot ctangle ctangleboot tie otangle \
              web2c/web2c web2c/fixwrites web2c/makecpool web2c/splitup; do
    replacements+=("$NATIVE/texk/web2c/$tool")
  done
  echo "python3 $WRAPPER ${replacements[*]} -- $compiler"
}

stage_port_patches() {
  # After ownership recovery, rootful root no longer owns this checkout; trust only this path.
  local patch source
  local git_trust=()
  for patch in "$ROOT"/patches/xetex/port-*.patch; do
    [ -f "$patch" ] || continue
    source=$SRC/texlive-source
    git_trust=(-c "safe.directory=$source")
    case "${patch##*/}" in
      port-*-fontconfig-*) source=$SRC/fontconfig; git_trust=() ;;
    esac
    if GIT_CEILING_DIRECTORIES="$SRC" git "${git_trust[@]}" -C "$source" apply \
      --check --reverse "$patch" >/dev/null 2>&1; then
      echo "[patch] already applied: ${patch##*/}"
    elif GIT_CEILING_DIRECTORIES="$SRC" git "${git_trust[@]}" -C "$source" apply \
      --check "$patch" >/dev/null 2>&1; then
      GIT_CEILING_DIRECTORIES="$SRC" git "${git_trust[@]}" -C "$source" apply "$patch"
      echo "[patch] applied: ${patch##*/}"
    else
      echo "Patch is neither applicable nor already applied: ${patch##*/}" >&2
      exit 1
    fi
  done
}

stage_deps() {
  local cc cxx
  test -x "$GPERF_PREFIX/bin/gperf"
  stage_port_patches
  cc=$(wasm_compiler emcc)
  cxx=$(wasm_compiler em++)
  PATH="$NATIVE/texk/web2c:$NATIVE/texk/web2c/web2c:$PATH" \
    XETEX_AR=emar XETEX_RANLIB=emranlib configure_texlive "$WASM" "$cc" -Oz
  for library in zlib libpng teckit harfbuzz graphite2 pplib; do
    make -j"$JOBS" -C "$WASM/libs/$library" AR=emar RANLIB=emranlib
  done
  # Use the single-threaded libc's pthread stubs without enabling shared
  # memory through FreeType's Clang-specific -pthread detection.
  PTHREAD_CFLAGS=-D_REENTRANT PTHREAD_LIBS= CFLAGS="-Oz $PREFIX_MAP" \
    make -j"$JOBS" -C "$WASM/libs/freetype2" CC="$cc" AR=emar RANLIB=emranlib
  mkdir -p "$BUILD/wasm/expat"
  emcmake cmake -S "$SRC/expat-2.5.0" -B "$BUILD/wasm/expat" \
    "-DCMAKE_C_FLAGS=-Oz $PREFIX_MAP" -DEXPAT_BUILD_DOCS=OFF -DEXPAT_SHARED_LIBS=OFF \
    -DEXPAT_BUILD_EXAMPLES=OFF -DEXPAT_BUILD_FUZZERS=OFF \
    -DEXPAT_BUILD_TESTS=OFF -DEXPAT_BUILD_TOOLS=OFF
  cmake --build "$BUILD/wasm/expat" -j "$JOBS"
  # Cross-build ICU with the tools already compiled from this source tree.
  # Its configure cache selects GNU static make rules for Emscripten;
  # platform.h still selects U_PF_EMSCRIPTEN from the compiler defines.
  local icu=$WASM/libs/icu/icu-build
  mkdir -p "$icu"
  if [ ! -f "$icu/Makefile" ] || ! grep -q 'config/mh-linux' "$icu/icudefs.mk"; then
    (cd "$icu" && emconfigure "$SRC/texlive-source/libs/icu/icu-src/source/configure" \
    --host=wasm32-unknown-emscripten --build="$XETEX_BUILD_TRIPLE" \
    --with-cross-build="$NATIVE/libs/icu/icu-build" \
    --enable-static --disable-shared --disable-dyload --disable-layout \
    --disable-extras --disable-samples --disable-tests --disable-tools --disable-icuio \
    --with-data-packaging=static CC=emcc CXX=em++ AR=emar RANLIB=emranlib \
      CFLAGS="-Oz $PREFIX_MAP" CXXFLAGS="-Oz $PREFIX_MAP" icu_cv_host_frag=mh-linux)
  fi
  make -j"$JOBS" -C "$icu" \
    PKGDATA_OPTS="--without-assembly -O $icu/data/icupkg.inc"
  make -C "$WASM/libs/icu/include/unicode"
  mkdir -p "$BUILD/wasm/fontconfig"
  if [ ! -f "$BUILD/wasm/fontconfig/Makefile" ]; then
    (cd "$BUILD/wasm/fontconfig" && emconfigure "$SRC/fontconfig/configure" \
    --host=wasm32-unknown-emscripten --build="$XETEX_BUILD_TRIPLE" \
    --enable-static --disable-shared \
    --disable-docs --disable-cache-build --sysconfdir=/etc --localstatedir=/var \
    --with-expat-includes="$SRC/expat-2.5.0/lib" \
    --with-expat-lib="$BUILD/wasm/expat" \
    CC=emcc CXX=em++ AR=emar RANLIB=emranlib CFLAGS="-Oz $PREFIX_MAP" \
    FREETYPE_CFLAGS="-I$WASM/libs/freetype2 -I$WASM/libs/freetype2/freetype2" \
    FREETYPE_LIBS="-L$WASM/libs/freetype2 -lfreetype" \
      PKG_CONFIG_LIBDIR="$BUILD/wasm/empty-pkg-config")
  fi
  make -j"$JOBS" -C "$BUILD/wasm/fontconfig" AR=emar RANLIB=emranlib
}

stage_icu-trim() {
  python3 - "$ROOT" "$BUILD" "$NATIVE" "$WASM" <<'PY'
from pathlib import Path
import json, re, shutil, subprocess, sys
root, build, native, wasm = map(Path, sys.argv[1:])
archives = list((root / "src/texlive-source/libs/icu/icu-src/source/data/in").glob("icudt*l.dat"))
if len(archives) != 1:
    raise SystemExit("expected one pinned little-endian ICU data archive")
source = archives[0]
package = source.stem
entrypoint = package[:-1]
tool = native / "libs/icu/icu-build/bin/icupkg"
pkgdata = native / "libs/icu/icu-build/bin/pkgdata"
config = wasm / "libs/icu/icu-build/data/icupkg.inc"
entries = set(subprocess.check_output([tool, "-l", source], text=True).splitlines())
keep = set()
for line in (root / "config/xetex/icu-data-keep.txt").read_text().splitlines():
    keep.update(line.split("#", 1)[0].split())
if not keep or not keep <= entries:
    raise SystemExit(f"invalid ICU keep entries: {sorted(keep - entries)}")
if any(name.endswith(".dict") for name in keep):
    raise SystemExit("dictionary data must not be retained")
out = build / "icu-trim"
shutil.rmtree(out, ignore_errors=True)
out.mkdir(parents=True)
remove = out / "remove.txt"
remove.write_text("\n".join(sorted(entries - keep)) + "\n")
trimmed = out / source.name
def run_icupkg(arguments):
    result = subprocess.run([tool, *arguments], capture_output=True, text=True)
    if result.returncode == 0:
        return result.stdout
    # The retained root resource names dictionaries deliberately omitted
    # from this build. Reject every other unresolved dependency.
    lines = result.stderr.splitlines()
    allowed = entries - keep
    for line in lines:
        match = re.fullmatch(r"Item brkitr/root\.res depends on missing item (brkitr/[\w.-]+\.dict)", line)
        if result.returncode != 2 or not match or match[1] not in allowed:
            raise SystemExit(result.stderr)
    if not lines:
        raise SystemExit(f"icupkg failed with status {result.returncode}")
    with (out / "dictionary-references.log").open("a") as log:
        log.write(result.stderr)
    print("[icu] validated references to omitted dictionary data")
    return subprocess.check_output([tool, "--ignore-deps", *arguments], text=True)
run_icupkg(["-r", remove, source, trimmed])
actual = set(run_icupkg(["-l", trimmed]).splitlines())
if actual != keep:
    raise SystemExit("trimmed ICU contents differ from the keep list")
files = out / "files"
files.mkdir()
run_icupkg(["-x", "*", "-d", files, trimmed])
listing = out / "package.txt"
listing.write_text("\n".join(sorted(keep)) + "\n")
temporary = out / "tmp"
temporary.mkdir()
subprocess.run([pkgdata, "--without-assembly", "-O", config, "-m", "static",
                "-p", package, "-e", entrypoint, "-L", "icudata",
                "-r", "76.1", "-s", files, "-d", out, "-T", temporary,
                listing], cwd=config.parent, check=True)
if not (out / "libicudata.a").is_file():
    raise SystemExit("missing trimmed static ICU archive")
(out / "manifest.json").write_text(json.dumps({"source": source.name,
    "retained": sorted(keep), "removedCount": len(entries - keep),
    "sourceBytes": source.stat().st_size, "trimmedBytes": trimmed.stat().st_size},
    indent=2) + "\n")
PY
}

stage_tex() {
  # After ownership recovery, rootful root no longer owns this checkout; trust only this path.
  local cc cxx flags patch=$ROOT/patches/xetex/0001-texkit-font-fallback.patch
  stage_port_patches
  if GIT_CEILING_DIRECTORIES="$SRC" git -c "safe.directory=$SRC/texlive-source" -C "$SRC/texlive-source" apply \
    --check --reverse "$patch" >/dev/null 2>&1; then
    echo "[patch] already applied: ${patch##*/}"
  elif GIT_CEILING_DIRECTORIES="$SRC" git -c "safe.directory=$SRC/texlive-source" -C "$SRC/texlive-source" apply \
    --check "$patch" >/dev/null 2>&1; then
    GIT_CEILING_DIRECTORIES="$SRC" git -c "safe.directory=$SRC/texlive-source" -C "$SRC/texlive-source" apply "$patch"
    echo "[patch] applied: ${patch##*/}"
  else
    echo "Patch is neither applicable nor already applied: ${patch##*/}" >&2
    exit 1
  fi
  cc=$(wasm_compiler emcc)
  cxx=$(wasm_compiler em++)
  # Build the linked library without recursing into upstream manuals.
  make -j"$JOBS" -C "$WASM/texk/kpathsea" libkpathsea.la AR=emar RANLIB=emranlib
  make -j"$JOBS" -C "$WASM/texk/web2c/lib" AR=emar RANLIB=emranlib
  # Preserve the upstream collision-avoidance symbol map without copying
  # its full build system. Both copies of each declaration use this map.
  flags=$(python3 - "$SRC/siglum/Makefile" <<'PY'
from pathlib import Path
import re, sys
text = Path(sys.argv[1]).read_text()
match = re.search(r"^DVIPDFMX_REDEFINE\s*=\s*(.*)$", text, re.M)
if match is None:
    raise SystemExit("missing upstream converter symbol map")
print(" ".join("-D" + name + "=busydvipdfmx_" + name for name in match[1].split()))
PY
  )
  rm -f "$WASM/texk/dvipdfm-x/dvipdfmx.o"
  # Remove libpaper's generated-header prerequisites as well as link flags.
  make -j"$JOBS" -C "$WASM/texk/dvipdfm-x" \
    LIBPAPER_LIBS= LIBPAPER_INCLUDES= LIBPAPER_DEPEND= \
    xdvipdfmx CC="emcc -Oz $PREFIX_MAP $flags" CXX="em++ -Oz $PREFIX_MAP $flags" \
    AR=emar RANLIB=emranlib
  # Compile the standalone target first, then rename only its entry point.
  rm -f "$WASM/texk/dvipdfm-x/dvipdfmx.o"
  make -C "$WASM/texk/dvipdfm-x" dvipdfmx.o \
    LIBPAPER_LIBS= LIBPAPER_INCLUDES= LIBPAPER_DEPEND= \
    CC="emcc -Oz $PREFIX_MAP -Dmain=busymain_xdvipdfmx $flags"
  emar rcs "$WASM/texk/dvipdfm-x/busytex_xdvipdfmx.a" "$WASM/texk/dvipdfm-x/"*.o
  make -j"$JOBS" -C "$WASM/texk/web2c" \
    synctexdir/xetex-synctex.o xetex-xetexini.o xetex-xetex0.o \
    xetex-xetex-pool.o xetexdir/xetex-xetexextra.o libxetex.a libmd5.a \
    CC="$cc $PREFIX_MAP -Dmain=busymain_xetex -Dprivileged=privileged -Oz" \
    CXX="$cxx $PREFIX_MAP -Dmain=busymain_xetex -Dprivileged=privileged -Oz" \
    AR=emar RANLIB=emranlib
  cp "$WASM/texk/web2c/libxetex.a" "$WASM/texk/web2c/busytex_libxetex.a"
}

stage_link() {
  local web=$WASM/texk/web2c icu=$WASM/libs/icu/icu-build/lib
  local data=$icu/libicudata.a
  if [ -f "$ROOT/config/xetex/icu-data-keep.txt" ]; then
    data=$BUILD/icu-trim/libicudata.a
    test -f "$data"
  fi
  emcc -Oz "$PREFIX_MAP" -DBUSYTEX_XETEX -DBUSYTEX_XDVIPDFMX \
    -c "$ROOT/patches/xetex/siglum/busytex.c" -o "$BUILD/wasm/entry.o"
  em++ -Oz -o "$BUILD/xetex.js" "$BUILD/wasm/entry.o" \
    "$web/synctexdir/xetex-synctex.o" "$web/xetex-xetexini.o" \
    "$web/xetex-xetex0.o" "$web/xetex-xetex-pool.o" \
    "$web/xetexdir/xetex-xetexextra.o" "$web/lib/lib.a" \
    "$web/libmd5.a" "$web/busytex_libxetex.a" \
    "$WASM/texk/dvipdfm-x/busytex_xdvipdfmx.a" \
    "$WASM/libs/harfbuzz/libharfbuzz.a" "$WASM/libs/graphite2/libgraphite2.a" \
    "$WASM/libs/teckit/libTECkit.a" "$WASM/libs/libpng/libpng.a" \
    "$BUILD/wasm/fontconfig/src/.libs/libfontconfig.a" \
    "$WASM/libs/freetype2/libfreetype.a" \
    "$WASM/libs/zlib/libz.a" \
    "$icu/libicuuc.a" "$data" \
    "$WASM/texk/kpathsea/.libs/libkpathsea.a" "$BUILD/wasm/expat/libexpat.a" \
    -sMODULARIZE=1 -sEXPORT_NAME=xetex -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 \
    -sFORCE_FILESYSTEM=1 -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=33554432 \
    -sMAXIMUM_MEMORY=268435456 -sABORTING_MALLOC=1 -sENVIRONMENT=web,worker,node \
    '-sEXPORTED_FUNCTIONS=["_main","_flush_streams","_setenv","_unsetenv","_malloc","_free","_sbrk"]' \
    '-sEXPORTED_RUNTIME_METHODS=["callMain","FS","ENV","NODEFS","MEMFS"]' \
    -lnodefs.js
}

stage_host() {
  # Compile the pinned native hash generator without installing host tools.
  local gperf_version gperf_build=$BUILD/native/gperf-build
  gperf_version=$(python3 - "$ROOT/toolchain.lock.json" <<'PY'
import json, sys
print(json.load(open(sys.argv[1]))['gperfVersion'])
PY
  )
  mkdir -p "$gperf_build"
  if [ ! -f "$gperf_build/Makefile" ]; then
    (cd "$gperf_build" && "$SRC/gperf-$gperf_version/configure" \
      --prefix="$GPERF_PREFIX" CC=gcc CXX=g++)
  fi
  make -j"$JOBS" -C "$gperf_build"
  make -C "$gperf_build" install
  "$GPERF_PREFIX/bin/gperf" --version
  configure_texlive "$NATIVE" gcc -O3
  make -j"$JOBS" -C "$NATIVE/texk/web2c" tangle ctangle tie otangle
  make -j"$JOBS" -C "$NATIVE/texk/web2c/web2c" web2c fixwrites makecpool splitup
  make -j"$JOBS" -C "$NATIVE/libs/icu"
  make -j"$JOBS" -C "$NATIVE/libs/icu/icu-build" \
    PKGDATA_OPTS="--without-assembly -O $NATIVE/libs/icu/icu-build/data/icupkg.inc"
  mkdir -p "$NATIVE/libs/freetype2/ft-build"
  gcc -O3 "$SRC/texlive-source/libs/freetype2/freetype-src/src/tools/apinames.c" \
    -o "$NATIVE/libs/freetype2/ft-build/apinames"
  for tool in tangle ctangle tie otangle web2c/web2c web2c/fixwrites \
              web2c/makecpool web2c/splitup; do
    test -x "$NATIVE/texk/web2c/$tool"
  done
  for tool in icupkg pkgdata; do
    test -x "$NATIVE/libs/icu/icu-build/bin/$tool"
  done
}

stages=(host deps icu-trim tex link)
if [ "$#" -gt 0 ]; then stages=("$@"); fi
for stage in "${stages[@]}"; do
  declare -F "stage_$stage" >/dev/null || {
    echo "Unknown or unimplemented stage: $stage" >&2
    exit 1
  }
  echo "[build] $stage"
  TIMEFORMAT="[time] $stage real=%R user=%U sys=%S"
  time "stage_$stage"
done
