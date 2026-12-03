#!/bin/sh
# Pack the XeTeX files and core mapping with normalized archive metadata.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
STAGING="$ROOT/build/cjk/texfiles-xetex-staging"
OUT="$ROOT/build/cjk/texfiles-xetex.tar.gz"
python3 "$ROOT/tests/xetex/test_core_inputs.py" --verify-generated-map
python3 - "$ROOT" "$STAGING" <<'PY'
from pathlib import Path
import os
import shutil
import sys
root, staging = map(Path, sys.argv[1:])
view = (root / 'build/xetex/texmf-view').resolve()
paths = (root / 'closure/xetex-closure-list.txt').read_text().splitlines()
assert paths and paths == sorted(set(paths)), 'unsorted or duplicate closure'
if staging.exists():
    shutil.rmtree(staging)
for path in paths:
    assert path and not path.startswith('/') and '\\' not in path
    assert all(part not in ('', '.', '..') for part in path.split('/'))
    source = (view / path).resolve()
    assert source.is_relative_to(view) and source.is_file(), path
    target = staging / 'texmf-dist' / path
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    os.chmod(target, 0o644)
target = staging / 'texkit/core-paths.tsv'
target.parent.mkdir(parents=True, exist_ok=True)
shutil.copyfile(root / 'closure/xetex-core-paths.tsv', target)
os.chmod(target, 0o644)
PY
tar --format=ustar --sort=name --mtime='1970-01-01 00:00:00 UTC' \
  --owner=0 --group=0 --numeric-owner --mode='u=rwX,go=rX' \
  -czf "$OUT" -C "$STAGING" .
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
tar -xzf "$OUT" -C "$TMP"
diff -r "$TMP" "$STAGING" >/dev/null
python3 "$ROOT/scripts/scan-artifacts.py" "$OUT"
python3 - "$OUT" <<'PY'
from pathlib import Path
import hashlib
import sys
import tarfile
path = Path(sys.argv[1])
with tarfile.open(path) as archive:
    count = sum(member.isfile() for member in archive.getmembers())
print(f'pack ok: files={count} bytes={path.stat().st_size} sha256={hashlib.sha256(path.read_bytes()).hexdigest()}')
PY
