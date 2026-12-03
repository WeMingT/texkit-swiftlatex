#!/usr/bin/env python3
"""Supervise a host command with durable identity and disk safeguards."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import uuid
from datetime import datetime, timezone


START_RESERVE = 4 * 1024**3 + 256 * 1024**2


def now():
    return datetime.now(timezone.utc).isoformat()


def atomic_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp-" + uuid.uuid4().hex)
    try:
        with temporary.open("x") as output:
            json.dump(value, output, indent=2, sort_keys=True)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def available_bytes(path):
    value = os.statvfs(path)
    return value.f_bavail * value.f_frsize


def read_budget(value):
    return json.loads(Path(value).read_text()) if isinstance(value, (str, Path)) else value


def check_budget(budget, phase):
    records = read_budget(budget).get("phases", {}).get(phase)
    if not isinstance(records, list) or not records:
        raise ValueError("missing disk budget for phase " + phase)
    volumes = {}
    for record in records:
        path = Path(record["path"])
        peak = record["peakAdditionalBytes"]
        if not path.is_absolute() or not path.exists() or path.is_symlink():
            raise ValueError("budget paths must be existing absolute filesystem paths")
        if type(peak) is not int or peak < 0:
            raise ValueError("disk peaks must be nonnegative integer bytes")
        device = path.stat().st_dev
        if device not in volumes:
            volumes[device] = {"path": str(path), "device": device, "peakAdditionalBytes": peak}
        else:
            volumes[device]["peakAdditionalBytes"] = max(peak, volumes[device]["peakAdditionalBytes"])
    for record in volumes.values():
        record["availableBytes"] = available_bytes(record["path"])
        record["projectedRemainingBytes"] = record["availableBytes"] - record["peakAdditionalBytes"]
        if record["projectedRemainingBytes"] < START_RESERVE:
            raise ValueError("disk projection below startup reserve: " + record["path"])
    return list(volumes.values())


def process_identity(pid):
    text = Path(f"/proc/{pid}/stat").read_text()
    return {"pid": pid, "bootId": Path("/proc/sys/kernel/random/boot_id").read_text().strip(),
            "processStart": text.rsplit(")", 1)[1].split()[19]}


def resource_records(log):
    active, records = set(), []
    for line in Path(log).read_text().splitlines():
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if not isinstance(record, dict):
            continue
        if record.get("event") == "container-start":
            active.add(record["containerId"])
        elif record.get("event") == "container-end":
            active.discard(record["containerId"])
        elif record.get("label") in ("start", "end") and "memoryPeakBytes" in record:
            record["containerId"] = next(iter(active)) if len(active) == 1 else None
            records.append(record)
    return records


def classify_oom(resources, containers):
    if any(container.get("oomKilled") is True for container in containers):
        return True
    known = []
    for container in containers:
        samples = [record for record in resources if record.get("containerId") == container["id"] or
                   record.get("containerHostname") == container["id"][:12]]
        starts = [sample for sample in samples if sample.get("label") == "start"]
        ends = [sample for sample in samples if sample.get("label") == "end"]
        if len(starts) != 1 or len(ends) != 1:
            known.append(None)
            continue
        start, end = starts[0].get("memoryEvents"), ends[0].get("memoryEvents")
        if not isinstance(start, dict) or not isinstance(end, dict) or "oom_kill" not in start or "oom_kill" not in end:
            known.append(None)
        elif end["oom_kill"] < start["oom_kill"]:
            known.append(None)
        else:
            known.append(end["oom_kill"] > start["oom_kill"])
    if any(value is True for value in known):
        return True
    if known and all(value is False for value in known):
        return False
    return None


def input_identity(cwd, commit):
    actual = subprocess.check_output(["git", "-C", str(cwd), "rev-parse", "HEAD"], text=True).strip()
    if commit != actual:
        raise ValueError("command checkout HEAD does not match source commit")
    diff = subprocess.check_output(["git", "-C", str(cwd), "diff", "HEAD", "--binary"])
    names = subprocess.check_output(["git", "-C", str(cwd), "ls-files", "--others", "--exclude-standard", "-z"])
    untracked = []
    for raw in names.split(b"\0"):
        if raw:
            path = cwd / os.fsdecode(raw)
            if path.is_symlink() or not path.is_file():
                raise ValueError("untracked input is not a regular file")
            untracked.append({"path": os.fsdecode(raw), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    return {"head": actual, "dirty": bool(diff or untracked),
            "diffSha256": hashlib.sha256(diff).hexdigest(), "untracked": untracked}


def required_images(cwd):
    docker = cwd / "docker"
    if not docker.is_dir():
        return []
    return ["texkit-cjk-builder:" + hashlib.sha256((docker / "builder.Dockerfile").read_bytes() +
                                                   (docker / "requirements.txt").read_bytes()).hexdigest()[:12],
            "texkit-cjk-native:" + hashlib.sha256((docker / "native.Dockerfile").read_bytes()).hexdigest()[:12]]


def verify_write_volumes(volumes, cwd, run_dir, env):
    paths = [cwd, run_dir, Path(tempfile.gettempdir())]
    images = required_images(cwd)
    identities = {}
    if images:
        for image in images:
            identities[image] = subprocess.check_output(["docker", "image", "inspect", "--format", "{{.Id}}", image],
                                                        env=env, text=True).strip()
        data_root = subprocess.check_output(["docker", "info", "--format", "{{.DockerRootDir}}"], env=env, text=True).strip()
        paths.append(Path(data_root))
    devices = {volume["device"] for volume in volumes}
    for path in paths:
        if not path.is_absolute() or not path.exists() or path.stat().st_dev not in devices:
            raise ValueError("disk budget does not cover write filesystem: " + str(path))
    return {"paths": [str(path) for path in paths], "images": identities}


def parse_run(args):
    options, sources, image, cidfile, remove = [], [], None, None, False
    values = {"-v", "--volume", "-w", "--workdir", "-e", "--env", "--network", "--label",
              "--name", "--user", "--entrypoint", "--mount", "--cidfile", "--pull"}
    flags = {"-i", "--interactive", "-t", "--tty", "--init"}
    index = 0
    while index < len(args):
        option = args[index]
        if not option.startswith("-"):
            image = option
            break
        if option == "--rm":
            remove = True
            index += 1
            continue
        key, equal, value = option.partition("=")
        if key in flags and not equal:
            options.append(option)
            index += 1
            continue
        if key not in values:
            raise ValueError("unsupported Docker run option: " + option)
        if not equal:
            index += 1
            if index >= len(args):
                raise ValueError("missing Docker option value")
            value = args[index]
        if key == "--cidfile":
            cidfile = Path(value)
            if cidfile.exists():
                raise ValueError("CID file already exists")
        elif key == "--pull":
            if value != "never":
                raise ValueError("Docker pulls are forbidden")
        else:
            options.extend([key, value])
        if key in ("-v", "--volume"):
            source = value.split(":", 1)[0]
            if not source.startswith("/"):
                raise ValueError("only explicit bind mounts are supported")
            sources.append(str(Path(source).resolve()))
        elif key == "--mount":
            parts = dict(part.split("=", 1) for part in value.split(","))
            if parts.get("type") != "bind":
                raise ValueError("only bind mounts are supported")
            sources.append(str(Path(parts.get("source", parts.get("src", ""))).resolve()))
        index += 1
    if image is None:
        raise ValueError("missing Docker image")
    return options, image, args[index + 1:], sorted(sources), cidfile, remove


def inspect_owned(config, entry):
    result = subprocess.run([config["docker"], "inspect", entry["id"]], capture_output=True, text=True)
    if result.returncode:
        if entry.get("complete"):
            return None
        raise ValueError("cannot inspect registered container " + entry["id"])
    container = json.loads(result.stdout)[0]
    labels = container["Config"].get("Labels") or {}
    sources = sorted(mount["Source"] for mount in container.get("Mounts", []) if mount["Type"] == "bind")
    if container["Id"] != entry["id"] or labels.get("texkit.run") != config["runId"] or sources != entry["mountSources"]:
        raise ValueError("container identity, label or mounts do not prove ownership")
    return container


def docker_proxy(guard, args):
    guard = Path(guard)
    config = json.loads((guard / "config.json").read_text())
    real = config["docker"]
    if not args:
        return 88
    verb = args[0]
    if verb != "run":
        readable = verb in ("inspect", "ps", "info", "version") or args[:2] in (["image", "inspect"], ["system", "df"])
        if readable:
            return subprocess.call([real, *args])
        if verb in ("kill", "stop", "rm"):
            ids, index = [], 1
            while index < len(args):
                argument = args[index]
                if argument in ("--signal", "--time"):
                    index += 1
                    if index == len(args):
                        return 88
                    value = args[index]
                    if argument == "--signal" and (verb != "kill" or value not in ("INT", "TERM", "KILL")):
                        return 88
                    if argument == "--time" and (verb != "stop" or not value.isdigit()):
                        return 88
                elif verb == "rm" and argument in ("-f", "--force"):
                    pass
                elif re.fullmatch(r"[0-9a-f]{64}", argument):
                    ids.append(argument)
                else:
                    print("Unregistered container selector forbidden", file=sys.stderr)
                    return 88
                index += 1
            for cid in ids:
                entry = next((json.loads(path.read_text()) for path in (guard / "containers").glob("*.json")
                              if json.loads(path.read_text())["id"] == cid), None)
                if entry is None:
                    raise ValueError("container mutation lacks a registered CID")
                inspect_owned(config, entry)
            if ids:
                return subprocess.call([real, *args])
        print("Image or unowned container mutation forbidden", file=sys.stderr)
        return 88
    options, image, command, sources, cidfile, remove = parse_run(args[1:])
    if image not in config["allowedImages"]:
        raise ValueError("image is not one of the existing pinned toolchains")
    (guard / "containers").mkdir(exist_ok=True)
    with (guard / "launch.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if (guard / "closed").exists():
            return 89
        result = subprocess.run([real, "create", "--pull=never", "--label", "texkit.run=" + config["runId"],
                                 *options, image, *command], capture_output=True, text=True)
        if result.returncode:
            sys.stderr.write(result.stderr)
            return result.returncode
        cid = result.stdout.strip()
        if not re.fullmatch(r"[0-9a-f]{64}", cid):
            raise ValueError("Docker create did not return a complete CID")
        entry = {"id": cid, "mountSources": sources, "image": image, "complete": False,
                 "createdAt": now(), "oomKilled": None}
        record = guard / "containers" / (cid + ".json")
        atomic_json(record, entry)
        if cidfile is not None:
            with cidfile.open("x") as output:
                output.write(cid + "\n")
        if (guard / "closed").exists():
            inspect_owned(config, entry)
            subprocess.run([real, "rm", cid], check=True, stdout=subprocess.DEVNULL)
            entry.update(complete=True, exitCode=89, reason="launch gate closed during creation")
            atomic_json(record, entry)
            return 89
        attached = [real, "start", "-a"]
        if "-i" in options or "--interactive" in options:
            attached.append("-i")
        print(json.dumps({"event": "container-start", "containerId": cid}), file=sys.stderr, flush=True)
        process = subprocess.Popen([*attached, cid])
    code = process.wait()
    container = inspect_owned(config, entry)
    if container is not None:
        if container["State"]["Running"]:
            raise ValueError("attached command exited while its container remains running")
        entry["oomKilled"] = container["State"].get("OOMKilled")
    entry.update(complete=True, exitCode=code, finishedAt=now())
    atomic_json(record, entry)
    print(json.dumps({"event": "container-end", "containerId": cid}), file=sys.stderr, flush=True)
    if remove:
        subprocess.run([real, "rm", cid], check=True, stdout=subprocess.DEVNULL)
    return code


def stop_owned(guard):
    (guard / "closed").touch()
    config = json.loads((guard / "config.json").read_text())
    with (guard / "launch.lock").open("a") as lock:
        deadline = time.monotonic() + 30
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() > deadline:
                    raise ValueError("in-flight container creation has not resolved")
                time.sleep(.05)
        for path in (guard / "containers").glob("*.json"):
            entry = json.loads(path.read_text())
            container = inspect_owned(config, entry)
            if container and container["State"]["Running"]:
                subprocess.run([config["docker"], "stop", "--time", "30", entry["id"]],
                               check=True, stdout=subprocess.DEVNULL, timeout=40)
                container = inspect_owned(config, entry)
                if container and container["State"]["Running"]:
                    raise ValueError("owned container did not stop")


def supervise(argv, cwd, env, run_dir, phase, disk_budget, sample_seconds=1):
    cwd, run_dir = Path(cwd).resolve(), Path(run_dir).absolute()
    if run_dir.exists() or run_dir.resolve() != run_dir or run_dir.is_relative_to(cwd) or run_dir == cwd:
        raise ValueError("supervision directory must be new and outside the command checkout")
    run_dir.mkdir(parents=True)
    commit = env.get("TEXKIT_SOURCE_COMMIT", env.get("GITHUB_SHA"))
    status = {"schemaVersion": 1, "runId": uuid.uuid4().hex, "commit": commit,
              **process_identity(os.getpid()), "phase": phase, "step": list(argv),
              "updatedAt": now(), "state": "running", "exitCode": None, "reason": None,
              "log": str(run_dir / "command.log"), "minimumAvailableBytes": {}, "artifacts": [],
              "oom": None, "unavailable": {"oom": "no attributable container evidence"}}
    def save():
        status["updatedAt"] = now()
        atomic_json(run_dir / "status.json", status)
    try:
        status["inputs"] = input_identity(cwd, commit)
        volumes = check_budget(disk_budget, phase)
        status["writeVolumes"] = verify_write_volumes(volumes, cwd, run_dir, env)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        status.update(state="blocked", reason=str(error), exitCode=1)
        save()
        return 1
    status["budget"] = volumes
    docker = shutil.which("docker", path=env.get("PATH"))
    guard = run_dir / "guard"
    guard.mkdir()
    atomic_json(guard / "config.json", {"runId": status["runId"], "guard": str(guard),
                                       "docker": docker, "allowedImages": required_images(cwd)})
    (guard / "containers").mkdir()
    shim = guard / "docker"
    shim.write_text("#!/bin/sh\nexec " + shlex.quote(sys.executable) + " " + shlex.quote(str(Path(__file__).resolve())) +
                    " docker-proxy " + shlex.quote(str(guard)) + ' "$@"\n')
    shim.chmod(0o755)
    command_env = dict(env, PATH=str(guard) + os.pathsep + env.get("PATH", os.defpath))
    received = []
    old_handlers = {}
    if __import__("threading").current_thread() is __import__("threading").main_thread():
        for signum in (signal.SIGINT, signal.SIGTERM):
            old_handlers[signum] = signal.signal(signum, lambda signum, frame: received.append(signum))
    save()
    process = None
    try:
        with Path(status["log"]).open("w") as log:
            process = subprocess.Popen(argv, cwd=cwd, env=command_env, stdout=log, stderr=subprocess.STDOUT,
                                       start_new_session=True)
            status["commandIdentity"] = process_identity(process.pid)
            while True:
                low = False
                for volume in volumes:
                    free = available_bytes(volume["path"])
                    key = str(volume["device"])
                    status["minimumAvailableBytes"][key] = min(free, status["minimumAvailableBytes"].get(key, free))
                    low |= free < START_RESERVE
                try:
                    status["hostMemoryPSI"] = Path("/proc/pressure/memory").read_text()
                except OSError as error:
                    status["hostMemoryPSI"] = None
                    status["unavailable"]["hostMemoryPSI"] = str(error)
                save()
                if low or received:
                    status["reason"] = "disk low water" if low else "signal " + str(received[0])
                    stop_owned(guard)
                    if process.poll() is None:
                        os.killpg(process.pid, signal.SIGTERM)
                    try:
                        process.wait(timeout=30)
                    except subprocess.TimeoutExpired as error:
                        raise ValueError("command process group has not exited") from error
                    status.update(state="failed", exitCode=process.returncode or 1)
                    break
                code = process.poll()
                if code is not None:
                    status.update(state="passed" if code == 0 else "failed", exitCode=code)
                    break
                time.sleep(sample_seconds)
        entries = [json.loads(path.read_text()) for path in (guard / "containers").glob("*.json")]
        status["containers"] = entries
        for entry in entries:
            container = inspect_owned(json.loads((guard / "config.json").read_text()), entry)
            if container and container["State"]["Running"]:
                raise ValueError("command finished with a surviving owned container")
        status["resourceSnapshots"] = resource_records(status["log"])
        status["oom"] = classify_oom(status["resourceSnapshots"], entries)
        if status["oom"] is not None:
            status["unavailable"].pop("oom", None)
        (guard / "closed").touch()
        if any(value < 4 * 1024**3 for value in status["minimumAvailableBytes"].values()):
            status["reserveViolation"] = True
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        status.update(state="blocked", reason=str(error), exitCode=1)
        (guard / "closed").touch()
    finally:
        for signum, handler in old_handlers.items():
            signal.signal(signum, handler)
        save()
    return status["exitCode"]


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] == "docker-proxy":
        try:
            return docker_proxy(argv[1], argv[2:])
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            print(str(error), file=sys.stderr)
            return 88
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--disk-budget", type=Path, required=True)
    parser.add_argument("--phase", required=True)
    parser.add_argument("--cwd", type=Path, required=True)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args(argv)
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command:
        parser.error("a command is required after --")
    return supervise(command, args.cwd, dict(os.environ, TEXKIT_SOURCE_COMMIT=args.commit),
                     args.work, args.phase, args.disk_budget)


if __name__ == "__main__":
    sys.exit(main())
