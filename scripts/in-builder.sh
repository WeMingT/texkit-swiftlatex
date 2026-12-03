#!/usr/bin/env bash
# Run commands in the pinned toolchain without inheriting host tool state.
set -euo pipefail
ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
mount_path=/src/texkit-swiftlatex
network=bridge
image_kind=builder
cache_path=
while (($#)); do
  case "$1" in
    --mount|--network|--image|--cache)
      (($# >= 2)) || { echo "missing value: $1" >&2; exit 1; }
      case "$1" in
        --mount) mount_path=$2 ;;
        --network) network=$2 ;;
        --image) image_kind=$2 ;;
        --cache) cache_path=$2 ;;
      esac
      shift 2 ;;
    --) shift; break ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done
cache_mount=()
if [[ -n "$cache_path" ]]; then
  if [[ "${CI:-}" == true || "${GITHUB_ACTIONS:-}" == true ]]; then
    echo "cache mount is forbidden in CI" >&2; exit 1
  fi
  [[ "$image_kind" == builder ]] || { echo "cache requires the builder image" >&2; exit 1; }
  python3 - "$ROOT" "$cache_path" <<'PY'
from pathlib import Path
import sys
root, cache = map(Path, sys.argv[1:])
if not cache.is_absolute() or any(c in str(cache) for c in "\n\r:"):
    sys.exit("cache path must be absolute")
if cache.resolve() != cache or cache.is_relative_to(root) or root.is_relative_to(cache) or Path.home().is_relative_to(cache):
    sys.exit("cache must be a dedicated directory outside the checkout without symbolic links")
cache.mkdir(parents=True, exist_ok=True)
if not cache.is_dir():
    sys.exit("cache must be a directory")
PY
  cache_mount=(-v "$cache_path:/var/cache/texkit" -e TEXKIT_CACHE=/var/cache/texkit)
fi
(($#)) || { echo "a command is required after --" >&2; exit 1; }
[[ "$mount_path" == /* && "$mount_path" != *$'\n'* ]] || {
  echo "mount path must be absolute and contain no newline" >&2; exit 1;
}
[[ "$network" == none || "$network" == bridge ]] || {
  echo "network must be none or bridge" >&2; exit 1;
}
[[ "$image_kind" == builder || "$image_kind" == native ]] || {
  echo "image must be builder or native" >&2; exit 1;
}
image_hash=$(python3 - "$ROOT" "$image_kind" <<'PY'
import hashlib
import json
from pathlib import Path
import sys
root = Path(sys.argv[1])
lock = json.loads((root / "toolchain.lock.json").read_text())
dockerfile = root / "docker/builder.Dockerfile"
images = [line.split()[1] for line in dockerfile.read_text().splitlines()
          if line.startswith("FROM ")]
if images != [lock["builderTexliveImage"], lock["builderEmsdkImage"]]:
    sys.exit("builder Dockerfile images do not match toolchain.lock.json")
if sys.argv[2] == "native":
    dockerfile = root / "docker/native.Dockerfile"
    if not dockerfile.is_file():
        sys.exit("native image is not configured")
    lines = dockerfile.read_text().splitlines()
    if lines != ["FROM " + lock["builderTexliveImage"],
                 "COPY --from=" + lock["builderEmsdkImage"] + " /emsdk/node /emsdk/node"]:
        sys.exit("native Dockerfile images do not match toolchain.lock.json")
    payload = dockerfile.read_bytes()
else:
    payload = dockerfile.read_bytes() + (root / "docker/requirements.txt").read_bytes()
print(hashlib.sha256(payload).hexdigest()[:12])
PY
)
image_tag="texkit-cjk-${image_kind}:${image_hash}"
if ! docker image inspect "$image_tag" >/dev/null 2>&1; then
  docker build -f "$ROOT/docker/${image_kind}.Dockerfile" -t "$image_tag" "$ROOT/docker/"
fi
image_id=$(docker image inspect --format '{{.Id}}' "$image_tag")
[[ "$image_id" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "invalid toolchain image identity" >&2; exit 1; }
gitdir=$(git -C "$ROOT" rev-parse --path-format=absolute --git-dir)
common=$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir)
metadata=()
if [[ "$gitdir" != "$common" ]]; then
  [[ "$gitdir" == "$common/"* ]] || {
    echo "linked worktree gitdir must be inside its common directory" >&2; exit 1;
  }
  metadata=(-v "$common:$common:ro")
fi
host_needles="${HOME}:$(hostname):${ROOT}"
command_script='export EM_CACHE="$PWD/build/em-cache"
mount_roots=("$PWD")
if [[ -n "${TEXKIT_CACHE:-}" ]]; then mount_roots+=("$TEXKIT_CACHE"); fi
mount_owners=()
for mount_root in "${mount_roots[@]}"; do
  mount_owners+=("$(stat -c "%u:%g" "$mount_root")") || exit 1
done
child=""
signal_exit=0
signal_name=""
sample_resources() {
  if command -v python3 >/dev/null 2>&1 && [[ -f "$PWD/scripts/build-resources.py" ]]; then
    python3 "$PWD/scripts/build-resources.py" snapshot --label "$1" || \
      echo "Resource snapshot unavailable: $1" >&2
  else
    printf "{\"label\":\"%s\",\"memoryPeakBytes\":null,\"memoryEvents\":null,\"unavailable\":\"Python or resource reader absent\"}\n" "$1" >&2
  fi
}
reclaim() {
  command_exit=$?
  trap - EXIT
  reclaim_exit=0
  for index in "${!mount_roots[@]}"; do
    mount_owner=${mount_owners[$index]}
    owner_uid=${mount_owner%:*}
    owner_gid=${mount_owner#*:}
    find "${mount_roots[$index]}" -xdev \( ! -uid "$owner_uid" -o ! -gid "$owner_gid" \) \
      -exec chown -h "$mount_owner" {} + || reclaim_exit=$?
  done
  sample_resources end
  if ((reclaim_exit)); then echo "Mount ownership recovery failed (exit $reclaim_exit)" >&2; fi
  if ((command_exit)); then exit "$command_exit"; fi
  exit "$reclaim_exit"
}
forward_signal() {
  signal_name=$1
  signal_exit=$2
  if [[ -n "$child" ]]; then
    kill -s "$signal_name" -- "-$child" 2>/dev/null || \
      kill -s "$signal_name" "$child" 2>/dev/null || true
  fi
}
trap reclaim EXIT
trap "forward_signal INT 130" INT
trap "forward_signal TERM 143" TERM
sample_resources start
'
if [[ "$image_kind" == native ]]; then
  command_script+='shopt -s nullglob
nodes=(/emsdk/node/*/bin/node)
((${#nodes[@]} == 1)) || { echo "expected exactly one emsdk Node executable" >&2; exit 1; }
export PATH="${nodes[0]%/*}:$PATH"
'
fi
command_script+='env --default-signal=INT,QUIT setsid "$@" &
child=$!
if ((signal_exit)); then forward_signal "$signal_name" "$signal_exit"; fi
wait "$child"
command_exit=$?
if ((signal_exit)); then
  # A trapped signal interrupts wait; reap the command before recovery.
  trap "" INT TERM
  wait "$child" 2>/dev/null || true
  exit "$signal_exit"
fi
exit "$command_exit"'
exec docker run --rm --network "$network" \
  -v "$ROOT:$mount_path" "${metadata[@]}" "${cache_mount[@]}" -w "$mount_path" \
  -e "CI=${CI:-}" -e "GITHUB_ACTIONS=${GITHUB_ACTIONS:-}" \
  -e "TEXKIT_BUILDER_IMAGE_ID=$image_id" -e "TEXKIT_BUILDER_IMAGE_KIND=$image_kind" \
  -e SOURCE_DATE_EPOCH=1735689600 -e FORCE_SOURCE_DATE=1 \
  -e TEXLIVE_ROOT=/usr/local/texlive/2025 -e EMSDK=/emsdk \
  -e "EM_CACHE=$mount_path/build/em-cache" -e GIT_OPTIONAL_LOCKS=0 \
  -e "TEXKIT_HOST_NEEDLES=$host_needles" \
  -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory \
  -e "GIT_CONFIG_VALUE_0=$mount_path" \
  "$image_tag" bash -c "$command_script" bash "$@"
