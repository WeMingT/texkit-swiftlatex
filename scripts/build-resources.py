#!/usr/bin/env python3
"""Read attributable cgroup measurements and host memory pressure."""
import argparse
import json
import os
from pathlib import Path
import re
import sys


def mount_unescape(value):
    return re.sub(r"\\([0-7]{3})", lambda match: chr(int(match[1], 8)), value)


def locate_cgroup(proc_root=Path("/proc")):
    """Resolve the visible v2 cgroup without assuming a namespace root."""
    membership = (proc_root / "self/cgroup").read_text()
    relative = next(line.split(":", 2)[2] for line in membership.splitlines()
                    if line.startswith("0::"))
    for line in (proc_root / "self/mountinfo").read_text().splitlines():
        fields, filesystem = line.split(" - ", 1)
        if filesystem.split()[0] != "cgroup2":
            continue
        values = fields.split()
        root, mount = (mount_unescape(values[index]) for index in (3, 4))
        if relative == root:
            return Path(mount)
        prefix = root.rstrip("/") + "/"
        if relative.startswith(prefix):
            return Path(mount) / relative[len(prefix):]
    raise ValueError("no visible cgroup2 mount covers this process")


def snapshot(proc_root=Path("/proc"), cgroup_dir=None):
    proc_root = Path(proc_root)
    result = {"schemaVersion": 1, "memoryPeakBytes": None, "memoryEvents": None,
              "hostMemoryPSI": None, "sources": {}, "unavailable": {}}
    if cgroup_dir is None:
        try:
            cgroup_dir = locate_cgroup(proc_root)
        except (OSError, ValueError, StopIteration) as error:
            for name in ("memoryPeakBytes", "memoryEvents"):
                result["unavailable"][name] = str(error)
    paths = {"hostMemoryPSI": proc_root / "pressure/memory"}
    if cgroup_dir is not None:
        paths.update(memoryPeakBytes=Path(cgroup_dir) / "memory.peak",
                     memoryEvents=Path(cgroup_dir) / "memory.events")
    for name, path in paths.items():
        result["sources"][name] = str(path)
        try:
            value = path.read_text()
            if name == "memoryPeakBytes":
                value = int(value.strip())
                if value < 0:
                    raise ValueError("negative memory peak")
            elif name == "memoryEvents":
                value = {key: int(count) for key, count in
                         (line.split() for line in value.splitlines())}
                if not value or any(count < 0 for count in value.values()):
                    raise ValueError("invalid memory events")
            elif not value.strip():
                raise ValueError("empty memory pressure reading")
            result[name] = value
        except (OSError, ValueError) as error:
            result["unavailable"][name] = str(error)
    return result


def cgroup_mounts(proc_root):
    memberships = [line.split(":", 2) for line in (proc_root / "self/cgroup").read_text().splitlines()]
    found = []
    for line in (proc_root / "self/mountinfo").read_text().splitlines():
        fields, filesystem = line.split(" - ", 1)
        fs = filesystem.split()
        if fs[0] not in ("cgroup", "cgroup2"):
            continue
        values = fields.split()
        root, mount = (mount_unescape(values[index]) for index in (3, 4))
        controllers = set(fs[2].split(","))
        for hierarchy, names, relative in memberships:
            selected = {"cpu", "memory"} if fs[0] == "cgroup2" and hierarchy == "0" else set(names.split(",")) & controllers
            selected &= {"cpu", "memory"}
            if not selected:
                continue
            prefix = root.rstrip("/") + "/"
            if relative != root and not relative.startswith(prefix):
                continue
            suffix = "" if relative == root else relative[len(prefix):]
            if ".." in Path(suffix).parts:
                raise ValueError("invalid cgroup membership path")
            found.append((fs[0], Path(mount), Path(mount) / suffix, selected))
    return found


def resource_limit(kind, value, proc_root=Path("/proc"), affinity=None):
    """Choose startup concurrency from visible CPU and physical memory limits."""
    if kind not in ("matrix", "compile"):
        raise ValueError("unknown resource budget")
    proc_root = Path(proc_root)
    try:
        meminfo = (proc_root / "meminfo").read_text()
        available = re.search(r"^MemAvailable:\s+(\d+)\s+kB$", meminfo, re.MULTILINE)
        if not available:
            raise ValueError("physical memory availability is unknown")
        physical = int(available[1]) * 1024
        cpus = len(os.sched_getaffinity(0) if affinity is None else affinity)
        if cpus < 1:
            raise ValueError("CPU affinity is empty")
    except OSError as error:
        raise ValueError("CPU or physical memory availability is unknown") from error
    cpu_limits, memory_limits, sources, unknown, seen = [], [], [], [], set()
    try:
        mounts = cgroup_mounts(proc_root)
    except (OSError, ValueError) as error:
        mounts = []
        unknown.append(str(error))
    for version, mount, leaf, controllers in mounts:
        seen.update(controllers)
        path = leaf
        while True:
            for controller in sorted(controllers):
                try:
                    if controller == "cpu":
                        filename = "cpu.max" if version == "cgroup2" else "cpu.cfs_quota_us"
                        source = path / filename
                        sources.append(str(source))
                        if version == "cgroup2":
                            quota, period = source.read_text().split()
                            if int(period) <= 0:
                                raise ValueError("invalid CPU quota period")
                            if quota != "max":
                                if int(quota) <= 0:
                                    raise ValueError("invalid CPU quota")
                                cpu_limits.append(max(1, int(quota) // int(period)))
                        else:
                            quota = int(source.read_text())
                            period = int((path / "cpu.cfs_period_us").read_text())
                            if period <= 0 or quota == 0 or quota < -1:
                                raise ValueError("invalid CPU quota")
                            if quota != -1:
                                cpu_limits.append(max(1, quota // period))
                    else:
                        filename = "memory.max" if version == "cgroup2" else "memory.limit_in_bytes"
                        source = path / filename
                        sources.append(str(source))
                        limit = source.read_text().strip()
                        if limit != "max":
                            current_path = path / ("memory.current" if version == "cgroup2" else "memory.usage_in_bytes")
                            sources.append(str(current_path))
                            current = int(current_path.read_text())
                            if int(limit) < 0 or current < 0:
                                raise ValueError("invalid memory limit")
                            memory_limits.append(max(0, int(limit) - current))
                except FileNotFoundError as error:
                    # The global v2 root has no configurable limit files.
                    if not (version == "cgroup2" and path == mount and path != leaf
                            and not (path / "cpu.max").exists() and not (path / "memory.max").exists()):
                        unknown.append(str(error))
                except (OSError, ValueError) as error:
                    unknown.append(str(error))
            if path == mount:
                break
            path = path.parent
    if seen != {"cpu", "memory"}:
        unknown.append("cgroup CPU or memory limits are not visible")
    cpu = min([cpus, *cpu_limits])
    memory = min([physical, *memory_limits])
    reserve, per_job = 1024**3, (1024**3 if kind == "matrix" else 2 * 1024**3)
    maximum = min(cpu, max(0, (memory - reserve) // per_job))
    if unknown:
        maximum = min(maximum, 1)
    if maximum < 1:
        raise ValueError("insufficient physical or cgroup memory for one " + kind + " job")
    automatic_cpu = cpu if kind == "compile" or cpu <= 2 else cpu - 1
    automatic = min(maximum, automatic_cpu)
    if value == "auto":
        count = automatic
    elif re.fullmatch(r"[1-9][0-9]*", str(value)) and int(value) <= maximum:
        count = int(value)
    else:
        raise ValueError("requested concurrency exceeds CPU/memory limits or is invalid")
    return {"kind": kind, "count": count, "maximum": maximum, "auto": automatic,
            "affinityCPUs": cpus, "effectiveCPUs": cpu, "physicalAvailableBytes": physical,
            "memoryHeadroomBytes": memory, "reserveBytes": reserve, "perJobBytes": per_job,
            "sources": [str(proc_root / "meminfo"), *sources], "unavailable": unknown}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["snapshot", "limit"])
    parser.add_argument("kind", nargs="?", choices=["matrix", "compile"])
    parser.add_argument("value", nargs="?")
    parser.add_argument("--label")
    args = parser.parse_args(argv)
    if args.command == "limit":
        if args.kind is None or args.value is None or args.label:
            parser.error("limit requires a budget kind and auto or a positive count")
        try:
            result = resource_limit(args.kind, args.value)
        except ValueError as error:
            print(str(error), file=sys.stderr)
            return 1
        print(json.dumps(result, sort_keys=True), file=sys.stderr)
        print(result["count"])
        return 0
    if args.kind is not None or args.value is not None:
        parser.error("snapshot does not accept a concurrency budget")
    result = snapshot()
    if args.label:
        result["label"] = args.label
    print(json.dumps(result, sort_keys=True), file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
