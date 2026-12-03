#!/usr/bin/env python3
"""Run supported release workflows locally across isolated job checkouts."""
import argparse
import gzip
import hashlib
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import re
import shlex
import shutil
import stat
import subprocess
import sys
import tarfile
import time
from datetime import datetime, timezone
import yaml


ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("build_task", Path(__file__).with_name("run-build-task.py"))
supervisor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(supervisor)
CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1"
UPLOAD = "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9"
DOWNLOAD = "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333"
CACHE_RESTORE = 'actions/cache/restore@caa296126883cff596d87d8935842f9db880ef25'
CACHE_SAVE = 'actions/cache/save@caa296126883cff596d87d8935842f9db880ef25'
CACHE_KEY = "texkit-downloads-v1-${{ hashFiles('toolchain.lock.json', 'closure/tex-source-policy.json', 'release/tex-sources.json', 'scripts/fetch-sources.sh', 'scripts/tex-sources.py') }}"
CACHE_PATHS = (
    'src/.downloads/fontconfig-*.tar.gz', 'src/.downloads/expat-*.tar.gz',
    'src/.downloads/gperf-*.tar.gz', 'src/noto-cjk/*.otf', 'src/noto-cjk/LICENSE',
    'src/unihan/Unihan.zip', 'src/tex-sources/*.tar.xz',
    'src/engine-v1/texfiles.tar.gz', 'src/engine-v1/pdftocairo.js', 'src/engine-v1/engine-manifest.json',
    'src/engine-v2/engine-manifest.json', 'src/engine-v2/swiftlatexpdftex.worker.js',
    'src/engine-v2/swiftlatexpdftex.fmt', 'src/engine-v2/pdftocairo.js', 'src/engine-v2/texfiles.tar.gz')
CACHE_SAVE_CONDITION = "steps.src-cache.outputs.cache-hit != 'true'"
PUBLISH_CONDITIONS = tuple("github.repository == 'WeMingT/texkit-swiftlatex' && github.event_name == 'push' && github.ref == 'refs/tags/" + tag + "'"
                           for tag in ("cjk-v1", "engine-v2"))
PREPARE_DISK = "df -h\nsudo rm -rf -- /usr/local/lib/android /usr/share/dotnet /opt/ghc /opt/hostedtoolcache/CodeQL\ndf -h\nnproc\nfree -g"
KEEP_SUFFIXES = {".json", ".log", ".txt", ".md", ".tsv"}
MISSING_REPLAY_MEMBERS = {"build/xetex/xelatex-fmt-1.meta.json", "build/xetex/xelatex-fmt-2.meta.json",
                          "build/xetex/xelatex-fmt-source.ltx"}


def safe_name(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_.-]+", value) or value in (".", ".."):
        raise ValueError("invalid artifact or job name")
    return value


def relative_path(value):
    if not isinstance(value, str) or not value or "\x00" in value or "${{" in value:
        raise ValueError("invalid literal relative path")
    path = PurePosixPath(value)
    if path.is_absolute() or ".." in path.parts or any(c in value for c in "*?[]\\"):
        raise ValueError("paths must be literal and remain inside their tree")
    return path


def checked_path(root, relative):
    relative = relative_path(str(relative))
    path = Path(root)
    if path.is_symlink() or path.absolute().resolve() != path.absolute():
        raise ValueError("symlink root")
    for part in relative.parts:
        path = path / part
        if path.is_symlink():
            raise ValueError("symlink in artifact path: " + str(relative))
    return path


def validate_step(step):
    if isinstance(step, dict) and step.get('uses') in (CACHE_RESTORE, CACHE_SAVE):
        action = step['uses']
        if set(step) - {'name', 'uses', 'with', 'id', 'if'}:
            raise ValueError('unsupported cache step key')
        arguments = step.get('with')
        if not isinstance(arguments, dict) or set(arguments) != {'path', 'key'}:
            raise ValueError('unsupported cache parameters')
        if arguments['key'] != CACHE_KEY or not isinstance(arguments['path'], str) or tuple(arguments['path'].splitlines()) != CACHE_PATHS:
            raise ValueError('unsupported cache paths or key')
        if action == CACHE_RESTORE:
            if step.get('id') != 'src-cache' or 'if' in step:
                raise ValueError('unsupported cache restore identity or condition')
        elif step.get('if') != CACHE_SAVE_CONDITION or 'id' in step:
            raise ValueError('unsupported cache save condition or identity')
        return
    if not isinstance(step, dict) or set(step) - {"name", "run", "uses", "with", "env"}:
        raise ValueError("unsupported step key")
    if ("run" in step) == ("uses" in step):
        raise ValueError("each step must declare exactly one run or uses")
    if "env" in step:
        if not isinstance(step["env"], dict) or any(not isinstance(v, str) or "${{" in v for v in step["env"].values()):
            raise ValueError("only literal step environments are supported")
    if "run" in step:
        if not isinstance(step["run"], str) or "${{" in step["run"] or "with" in step:
            raise ValueError("unsupported run expression or parameters")
        if step.get("name") == "Prepare disk space" and step["run"].strip() != PREPARE_DISK:
            raise ValueError("unknown disk preparation step")
        return
    action, arguments = step["uses"], step.get("with", {})
    if not isinstance(arguments, dict):
        raise ValueError("action parameters must be a mapping")
    if action == CHECKOUT:
        if set(arguments) - {"ref", "persist-credentials"} or arguments.get("ref", "${{ github.sha }}") != "${{ github.sha }}" or arguments.get("persist-credentials") is not False:
            raise ValueError("unsupported checkout parameters")
    elif action in (UPLOAD, DOWNLOAD):
        allowed = {"name", "path"} | ({"if-no-files-found", "retention-days"} if action == UPLOAD else set())
        if set(arguments) - allowed or not {"name", "path"}.issubset(arguments):
            raise ValueError("unsupported artifact parameters")
        safe_name(arguments["name"])
        for path in arguments["path"].splitlines():
            if path.strip():
                relative_path(path.strip())
        if action == DOWNLOAD and len(arguments["path"].splitlines()) != 1:
            raise ValueError("download requires one directory")
        if action == UPLOAD:
            if arguments.get("if-no-files-found", "warn") not in ("error", "warn", "ignore"):
                raise ValueError("unknown empty upload policy")
            if "retention-days" in arguments and (type(arguments["retention-days"]) is not int or arguments["retention-days"] < 1):
                raise ValueError("invalid retention-days")
    else:
        raise ValueError("unknown action: " + str(action))


def load_jobs(workflow):
    definitions = workflow.get("jobs")
    if not isinstance(definitions, dict) or not definitions:
        raise ValueError("workflow has no jobs")
    jobs = {}
    for name, value in definitions.items():
        safe_name(name)
        job = dict(value, id=name)
        if "if" in job:
            if name != "publish" or job["if"] not in PUBLISH_CONDITIONS:
                raise ValueError("unknown job condition")
            job["skipped"] = True
        else:
            restored = False
            for step in job.get("steps", []):
                validate_step(step)
                if step.get('uses') == CACHE_RESTORE:
                    if restored:
                        raise ValueError('duplicate cache restore identity')
                    restored = True
                elif step.get('uses') == CACHE_SAVE and not restored:
                    raise ValueError('cache save requires an earlier matching restore')
        dependencies = job.get("needs", [])
        job["needs"] = [dependencies] if isinstance(dependencies, str) else dependencies
        if not isinstance(job["needs"], list) or any(d not in definitions for d in job["needs"]):
            raise ValueError("unknown job dependency")
        jobs[name] = job
    ordered, pending = [], dict(jobs)
    while pending:
        ready = [name for name, job in pending.items() if all(dep not in pending for dep in job["needs"])]
        if not ready:
            raise ValueError("cyclic workflow dependencies")
        for name in ready:
            ordered.append(pending.pop(name))
    return ordered


def upload(tree, store, name, paths, if_no_files_found):
    safe_name(name)
    members = []
    for relative in paths.splitlines():
        if not relative.strip():
            continue
        path = checked_path(tree, relative.strip())
        if path.exists():
            if not path.is_file():
                raise ValueError("uploads support ordinary files only")
            members.append(path)
    if not members:
        if if_no_files_found == "error":
            raise ValueError("no upload file matches")
        return []
    if len(set(members)) != len(members):
        raise ValueError("duplicate upload files")
    parent = Path(os.path.commonpath([str(path.parent) for path in members]))
    target = Path(store) / name
    target.mkdir(parents=True, exist_ok=False)
    names = []
    for member in members:
        relative = member.relative_to(parent)
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(member, destination)
        if member.read_bytes() != destination.read_bytes():
            raise ValueError("artifact copy differs from its producer")
        names.append(relative.as_posix())
    return sorted(names)


def download(store, name, tree, path):
    source = checked_path(store, safe_name(name))
    target = checked_path(tree, path)
    names = []
    for member in sorted(source.rglob("*")):
        if member.is_symlink():
            raise ValueError("linked artifact member")
        if member.is_file():
            relative = member.relative_to(source)
            destination = checked_path(target, relative.as_posix())
            destination.parent.mkdir(parents=True, exist_ok=True)
            if destination.exists():
                raise ValueError("artifact download would overwrite a file")
            shutil.copyfile(member, destination)
            if member.read_bytes() != destination.read_bytes():
                raise ValueError("downloaded bytes differ")
            names.append(relative.as_posix())
    if not names:
        raise ValueError("empty artifact download")
    return names


def run_step(tree, script, env, log):
    with Path(log).open("w") as output:
        return subprocess.call(["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", script],
                               cwd=tree, env=env, stdout=output, stderr=subprocess.STDOUT)


def clone_tree(repo, commit, target):
    if target.exists() or target.is_symlink():
        raise ValueError("job checkout already exists")
    subprocess.run(["git", "clone", "--no-local", "--no-hardlinks", "--no-tags", str(repo), str(target)],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    subprocess.run(["git", "-C", str(target), "checkout", "--detach", commit], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if subprocess.check_output(["git", "-C", str(target), "rev-parse", "HEAD"], text=True).strip() != commit:
        raise ValueError("job checkout identity mismatch")


def digest(path):
    checksum = hashlib.sha256()
    with Path(path).open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            checksum.update(block)
    return checksum.hexdigest()


def artifact_record(store, name, producer, names):
    return {"job": producer, "files": [{"path": name, "bytes": (store / name).stat().st_size,
                                        "sha256": digest(store / name)} for name in names]}


def verify_handoff(store, handoff, names):
    for name in names:
        artifact = handoff["artifacts"].get(name)
        if not artifact or not artifact["files"]:
            raise ValueError("missing handoff artifact " + name)
        source = checked_path(store, name)
        expected = {member["path"] for member in artifact["files"]}
        actual = {path.relative_to(source).as_posix() for path in source.rglob("*") if path.is_file() or path.is_symlink()}
        if actual != expected or len(expected) != len(artifact["files"]):
            raise ValueError("handoff member coverage differs")
        for member in artifact["files"]:
            path = checked_path(source, member["path"])
            if not path.is_file() or path.stat().st_size != member["bytes"] or digest(path) != member["sha256"]:
                raise ValueError("handoff bytes or hash differ: " + member["path"])


def packing_members(jobs):
    packs = {}
    for job in jobs:
        if job.get("skipped"):
            continue
        for step in job["steps"]:
            script = step.get("run", "").replace("\\\n", " ")
            for line in script.splitlines():
                match = re.search(r"\btar -czf ([^\s]+) (.+)$", line)
                if match:
                    name = relative_path(match[1]).name
                    members = shlex.split(match[2])
                    if not members or any(member.startswith("-") for member in members):
                        raise ValueError("unsupported tar packing declaration")
                    packs[name] = [str(relative_path(member)) for member in members]
    return packs


def verify_tar(path, expected, missing=()):
    missing = set(missing)
    if missing and missing != MISSING_REPLAY_MEMBERS:
        raise ValueError("undeclared missing replay members")
    with tarfile.open(path, "r:gz") as archive:
        members = archive.getmembers()
        names = [str(relative_path(member.name)) for member in members]
        if len(names) != len(set(names)) or set(names) != set(expected) - missing or any(not member.isfile() for member in members):
            raise ValueError("tar member set or types differ from the workflow declaration")
        return {member.name: {"bytes": member.size,
                              "sha256": hashlib.sha256(archive.extractfile(member).read()).hexdigest()}
                for member in members}


def verify_release(store, name, tree):
    if name not in ("cjk-assets", "pdftex-assets"):
        return
    manifest_name = "cjk-manifest.json" if name == "cjk-assets" else "engine-manifest.json"
    source = store / name
    committed = tree / "release" / manifest_name
    if (source / manifest_name).read_bytes() != committed.read_bytes():
        raise ValueError("release manifest bytes differ")
    manifest = json.loads(committed.read_text())
    expected = {asset["name"] for asset in manifest["assets"]} | {manifest_name}
    if name == "pdftex-assets":
        expected.add("tex-sources.tar.gz")
    if {path.name for path in source.iterdir()} != expected:
        raise ValueError("release artifact has missing or extra members")
    for asset in manifest["assets"]:
        path = source / asset["name"]
        if path.stat().st_size != asset["bytes"] or digest(path) != asset["sha256"]:
            raise ValueError("release asset bytes differ: " + asset["name"])


def tree_manifest(tree):
    records, directories, allocated = [], [], 0
    for parent, names, files in os.walk(tree, followlinks=False):
        parent = Path(parent)
        directories.append(parent.relative_to(tree).as_posix())
        allocated += parent.lstat().st_blocks * 512
        for name in sorted(names + files):
            path = parent / name
            info = path.lstat()
            if stat.S_ISDIR(info.st_mode):
                continue
            allocated += info.st_blocks * 512
            if stat.S_ISLNK(info.st_mode):
                payload = os.fsencode(os.readlink(path))
                record = {"path": path.relative_to(tree).as_posix(), "type": "link", "bytes": len(payload),
                          "sha256": hashlib.sha256(payload).hexdigest()}
            elif stat.S_ISREG(info.st_mode):
                record = {"path": path.relative_to(tree).as_posix(), "type": "file", "bytes": info.st_size,
                          "sha256": digest(path)}
            else:
                raise ValueError("special file in successful tree")
            records.append(record)
    return sorted(records, key=lambda r: r["path"]), sorted(directories), allocated


def verify_archive(path, selected):
    expected = {record["path"]: record for record in selected}
    with tarfile.open(path, "r:gz") as archive:
        members = archive.getmembers()
        if len(members) != len(expected) or {m.name for m in members} != set(expected):
            raise ValueError("archive count or member coverage differs")
        total = 0
        for member in members:
            record = expected[member.name]
            if not member.isfile() or member.size != record["bytes"]:
                raise ValueError("archive member type or byte count differs")
            if hashlib.sha256(archive.extractfile(member).read()).hexdigest() != record["sha256"]:
                raise ValueError("archive member hash differs")
            total += member.size
    if total != sum(record["bytes"] for record in selected):
        raise ValueError("archive total differs")
    return {"files": len(expected), "bytes": total, "sha256": digest(path)}


def ensure_inactive(tree, proc_root=Path("/proc")):
    """Check references and record session helpers that cannot be inspected."""
    target = str(tree.resolve())
    covered = []
    def inside(value):
        value = value.removesuffix(" (deleted)")
        return value == target or value.startswith(target + "/")
    for proc in proc_root.iterdir():
        if not proc.name.isdigit():
            continue
        try:
            owner = proc.stat().st_uid
        except FileNotFoundError:
            if proc.exists():
                raise ValueError("surviving process inspection gap: " + proc.name)
            continue
        if owner != os.getuid():
            continue
        try:
            state = (proc / "stat").read_text().rsplit(")", 1)[1].split()[0]
            # Terminated processes have no live userspace references.
            if state == "Z":
                continue
            for name in ("cwd", "root"):
                if inside(os.readlink(proc / name)):
                    raise ValueError("active process path: " + proc.name)
            for fd in (proc / "fd").iterdir():
                try:
                    value = os.readlink(fd)
                except FileNotFoundError:
                    try:
                        fd.lstat()
                    except FileNotFoundError:
                        continue
                    value = os.readlink(fd)
                if inside(value):
                    raise ValueError("active process descriptor: " + proc.name)
            for line in (proc / "maps").read_text().splitlines():
                fields = line.split(None, 5)
                if len(fields) == 6 and inside(fields[5]):
                    raise ValueError("active process mapping: " + proc.name)
        except FileNotFoundError:
            if proc.exists():
                raise ValueError("surviving process inspection gap: " + proc.name)
        except PermissionError as error:
            try:
                comm = (proc / "comm").read_text().strip()
            except OSError as comm_error:
                raise ValueError("uncovered inaccessible process: " + proc.name) from comm_error
            if comm not in {"systemd", "(sd-pam)", "ssh-agent", "sshd-session", "sshd"}:
                raise ValueError("uncovered inaccessible process: " + proc.name) from error
            covered.append((int(proc.name), comm))
    ids = subprocess.check_output(["docker", "ps", "-q"], text=True).split()
    if ids:
        containers = json.loads(subprocess.check_output(["docker", "inspect", *ids], text=True))
        for container in containers:
            for mount in container["Mounts"]:
                source = mount.get("Source", "")
                if source and (inside(source) or target.startswith(source.rstrip("/") + "/")):
                    raise ValueError("active container mount: " + container["Id"])
    for line in (proc_root / "self/mountinfo").read_text().splitlines():
        mount = re.sub(r"\\([0-7]{3})", lambda match: chr(int(match[1], 8)), line.split()[4])
        if inside(mount):
            raise ValueError("nested mount in successful tree")
    return sorted(covered)


def reclaim_tree(tree, evidence, store, handoff, artifact_names, results, job):
    if tree.is_symlink() or tree.parent.name != "trees" or tree.name != job or tree.resolve() != tree:
        raise ValueError("reclaim target is not this run's exact checkout")
    covered = ensure_inactive(tree)
    verify_handoff(store, handoff, artifact_names)
    records, directories, allocated = tree_manifest(tree)
    evidence.mkdir(parents=True, exist_ok=False)
    inactivity = {"beforeArchive": [list(pair) for pair in covered], "beforeDelete": None}
    supervisor.atomic_json(evidence / "inactivity.json", inactivity)
    for name, values in (("manifest.jsonl.gz", records), ("directories.jsonl.gz", directories)):
        with gzip.open(evidence / name, "wt") as output:
            for value in values:
                output.write(json.dumps(value, sort_keys=True) + "\n")
    selected = [record for record in records if record["type"] == "file" and record["bytes"] <= 1048576
                and Path(record["path"]).suffix in KEEP_SUFFIXES]
    find_command = ["find", str(tree), "-xdev", "-type", "f", "("]
    for index, suffix in enumerate(sorted(KEEP_SUFFIXES)):
        if index:
            find_command.append("-o")
        find_command.extend(["-name", "*" + suffix])
    find_command.extend([")", "-size", "-1048577c", "-print0"])
    independent = {Path(os.fsdecode(name)).relative_to(tree).as_posix()
                   for name in subprocess.check_output(find_command).split(b"\0") if name}
    if independent != {record["path"] for record in selected}:
        raise ValueError("independent archive selection differs")
    archive = evidence / "keep.tar.gz"
    with tarfile.open(archive, "w:gz") as output:
        for record in selected:
            output.add(tree / record["path"], arcname=record["path"], recursive=False)
    verification = verify_archive(archive, selected)
    supervisor.atomic_json(evidence / "verification.json", verification)
    again, again_directories, _ = tree_manifest(tree)
    if again != records or again_directories != directories:
        raise ValueError("successful tree changed during archiving")
    verify_handoff(store, handoff, artifact_names)
    before = supervisor.available_bytes(tree)
    with Path(results).open("a") as output:
        output.write("\n" + supervisor.now() + " job " + job + " passed; verified handoff " +
                     json.dumps({name: handoff["artifacts"][name] for name in artifact_names}, sort_keys=True) +
                     "; archive " + str(evidence) + " " + json.dumps(verification) + "; allocated " + str(allocated) + " bytes.\n")
        output.flush()
        os.fsync(output.fileno())
    inactivity["beforeDelete"] = [list(pair) for pair in ensure_inactive(tree)]
    supervisor.atomic_json(evidence / "inactivity.json", inactivity)
    shutil.rmtree(tree)
    after = supervisor.available_bytes(tree.parent)
    result = {"reclaimed": True, "allocatedBytes": allocated, "availableBefore": before, "availableAfter": after,
              "manifestFiles": len(records), "manifestBytes": sum(record["bytes"] for record in records),
              "evidence": str(evidence), "verification": verification, "inactivity": inactivity}
    supervisor.atomic_json(evidence / "reclaimed.json", result)
    with Path(results).open("a") as output:
        output.write(supervisor.now() + " job " + job + " reclaimed exact tree " + str(tree) + "; " + json.dumps(result) + "\n")
    return result


def run_topology(repo, commit, work, disk_budget, workflow=".github/workflows/cjk-build.yml",
                 jobs=None, artifacts=None, reclaim_success=False, results=None):
    repo, work = Path(repo).resolve(), Path(work).absolute()
    if work.exists() or work.resolve() != work or work.is_relative_to(repo) or repo.is_relative_to(work):
        raise ValueError("topology work directory must be new and independent")
    if bool(reclaim_success) != bool(results) or reclaim_success and jobs is not None:
        raise ValueError("reclaim/results must be paired and require the full topology")
    workflow = str(relative_path(workflow))
    text = subprocess.check_output(["git", "-C", str(repo), "show", commit + ":" + workflow], text=True)
    graph = load_jobs(yaml.safe_load(text))
    packs = packing_members(graph)
    selected = {job["id"] for job in graph} if jobs is None else set(jobs)
    if not selected or selected - {job["id"] for job in graph}:
        raise ValueError("invalid diagnostic job selection")
    producers = {step["with"]["name"]: job["id"] for job in graph if not job.get("skipped")
                 for step in job["steps"] if step.get("uses") == UPLOAD}
    omitted = {step["with"]["name"] for job in graph if job["id"] in selected and not job.get("skipped")
               for step in job["steps"] if step.get("uses") == DOWNLOAD and producers.get(step["with"]["name"]) not in selected}
    handoff = {"schemaVersion": 1, "commit": commit, "workflow": workflow,
               "workflowSha256": hashlib.sha256(text.encode()).hexdigest(), "artifacts": {}, "injections": []}
    external = None
    if omitted:
        if artifacts is None:
            raise ValueError("omitted upstream jobs require verified external artifacts")
        external = json.loads((Path(artifacts) / "handoff.json").read_text())
        if any(external.get(key) != handoff[key] for key in ("schemaVersion", "commit", "workflow", "workflowSha256")):
            raise ValueError("diagnostic handoff source or workflow identity differs")
        verify_handoff(Path(artifacts), external, omitted)
        for name in omitted:
            if external["artifacts"][name]["job"] != producers[name]:
                raise ValueError("handoff producer differs")
    elif artifacts is not None:
        raise ValueError("external artifacts are only for omitted upstream dependencies")
    for job in graph:
        if job["id"] in selected and not job.get("skipped"):
            supervisor.check_budget(disk_budget, job["id"])
    work.mkdir(parents=True)
    for name in ("trees", "logs", "artifacts", "evidence", "steps"):
        (work / name).mkdir()
    store = work / "artifacts"
    if external:
        for name in omitted:
            source = checked_path(artifacts, name)
            shutil.copytree(source, store / name)
            handoff["artifacts"][name] = external["artifacts"][name]
        handoff["injections"] = external.get("injections", [])
        verify_handoff(store, handoff, omitted)
    supervisor.atomic_json(store / "handoff.json", handoff)
    result = {"schemaVersion": 1, "commit": commit, "workflow": workflow, "kind": "cold" if jobs is None else "diagnostic",
              "state": "running", "startedAt": supervisor.now(), "jobs": [], "artifacts": {}, "seconds": None}
    status = {"schemaVersion": 1, "runId": work.name, "commit": commit, **supervisor.process_identity(os.getpid()),
              "phase": "topology", "step": "preflight", "updatedAt": supervisor.now(), "state": "running", "exitCode": None,
              "reason": None, "log": str(work / "logs"), "minimumAvailableBytes": {}, "artifacts": []}
    start = time.monotonic()
    def save():
        status["updatedAt"] = supervisor.now()
        supervisor.atomic_json(work / "result.json", result)
        supervisor.atomic_json(work / "status.json", status)
    save()
    try:
        for job in graph:
            name = job["id"]
            if name not in selected:
                continue
            record = {"id": name, "state": "running", "steps": [], "reclaimed": False}
            result["jobs"].append(record)
            if job.get("skipped"):
                record.update(state="skipped", reason="exact public release condition")
                save()
                continue
            status.update(phase=name, step="checkout")
            initial_volumes = supervisor.check_budget(disk_budget, name)
            tree = work / "trees" / name
            clone_tree(repo, commit, tree)
            record["startedAt"] = supervisor.now()
            job_start = time.monotonic()
            env = {key: value for key, value in os.environ.items() if not key.startswith(("TEXKIT_CACHE", "TEXKIT_REBUILD", "XETEX_JOBS"))}
            env.update(CI="true", GITHUB_ACTIONS="true", GITHUB_SHA=commit, TEXKIT_SOURCE_COMMIT=commit,
                       GITHUB_REPOSITORY="local/topology", GITHUB_WORKSPACE=str(tree))
            uploaded = []
            for index, step in enumerate(job["steps"], 1):
                status["step"] = index
                item = {"index": index, "name": step.get("name", step.get("uses", "run")), "state": "running"}
                record["steps"].append(item)
                save()
                step_start = time.monotonic()
                action = step.get("uses")
                if step.get("name") == "Prepare disk space":
                    item.update(state="skipped", reason="known runner disk preparation")
                elif action == CHECKOUT:
                    item.update(state="passed", parameters=step.get("with", {}), exitCode=0)
                elif action == CACHE_RESTORE:
                    item.update(state='passed', cacheHit=False, parameters=step['with'],
                                reason='local cache restore is always a miss', exitCode=0)
                elif action == CACHE_SAVE:
                    item.update(state='passed', noOp=True, parameters=step['with'],
                                reason='local cache save is a no-op', exitCode=0)
                elif action == UPLOAD:
                    arguments = step["with"]
                    artifact_name = arguments["name"]
                    names = upload(tree, store, artifact_name, arguments["path"], arguments.get("if-no-files-found", "warn"))
                    handoff["artifacts"][artifact_name] = artifact_record(store / artifact_name, artifact_name, name, names)
                    verify_handoff(store, handoff, [artifact_name])
                    for filename in names:
                        if filename in packs:
                            members = verify_tar(store / artifact_name / filename, packs[filename])
                            for member, identity in members.items():
                                source = checked_path(tree, member)
                                if source.stat().st_size != identity["bytes"] or digest(source) != identity["sha256"]:
                                    raise ValueError("packed bytes differ from producer tree")
                    verify_release(store, artifact_name, tree)
                    uploaded.append(artifact_name)
                    supervisor.atomic_json(store / "handoff.json", handoff)
                    item.update(state="passed", files=names, parameters=arguments, exitCode=0)
                elif action == DOWNLOAD:
                    arguments = step["with"]
                    artifact_name = arguments["name"]
                    verify_handoff(store, handoff, [artifact_name])
                    for member in handoff["artifacts"][artifact_name]["files"]:
                        if member["path"] in packs:
                            injections = [entry for entry in handoff.get("injections", []) if entry.get("artifact") == artifact_name and entry.get("path") == member["path"]]
                            missing = injections[0].get("missingMembers", []) if len(injections) == 1 else []
                            if injections and (len(injections) != 1 or injections[0].get("newSha256") != member["sha256"] or not re.fullmatch(r"[0-9a-f]{64}", injections[0].get("originalSha256", ""))):
                                raise ValueError("invalid injection provenance")
                            verify_tar(store / artifact_name / member["path"], packs[member["path"]], missing)
                    names = download(store, artifact_name, tree, arguments["path"])
                    item.update(state="passed", files=names, exitCode=0)
                else:
                    remaining = [{"path": volume["path"], "peakAdditionalBytes": max(0, volume["peakAdditionalBytes"] -
                                  max(0, volume["availableBytes"] - supervisor.available_bytes(volume["path"]))) } for volume in initial_volumes]
                    step_dir = work / "steps" / f"{name}-{index:02d}"
                    command_env = dict(env, **step.get("env", {}))
                    code = supervisor.supervise(["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", step["run"]],
                                                tree, command_env, step_dir, name, {"phases": {name: remaining}})
                    step_status = json.loads((step_dir / "status.json").read_text())
                    log = work / "logs" / f"{name}-{index:02d}.log"
                    if Path(step_status["log"]).exists():
                        shutil.copyfile(step_status["log"], log)
                    item.update(state=step_status["state"], exitCode=code, log=str(log), supervision=str(step_dir / "status.json"),
                                scriptSha256=hashlib.sha256(step["run"].encode()).hexdigest())
                    for device, free in step_status["minimumAvailableBytes"].items():
                        status["minimumAvailableBytes"][device] = min(free, status["minimumAvailableBytes"].get(device, free))
                    if code:
                        item["seconds"] = time.monotonic() - step_start
                        record.update(state=step_status["state"], seconds=time.monotonic() - job_start)
                        result["state"] = step_status["state"]
                        status.update(state=step_status["state"], exitCode=code, reason=step_status["reason"])
                        raise RuntimeError("workflow step failed: " + item["name"])
                item["seconds"] = time.monotonic() - step_start
                save()
            verify_handoff(store, handoff, uploaded)
            record.update(state="passed", seconds=time.monotonic() - job_start, artifacts=uploaded)
            save()
            if reclaim_success:
                record.update(reclaim_tree(tree, work / "evidence" / name, store, handoff, uploaded, results, name))
            save()
        result["state"] = "passed"
        status.update(state="passed", exitCode=0, reason=None, artifacts=handoff["artifacts"])
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, tarfile.TarError) as error:
        if result["state"] == "running":
            result["state"] = "blocked"
            status.update(state="blocked", exitCode=1)
        result["reason"] = str(error)
        status["reason"] = str(error)
    result.update(seconds=time.monotonic() - start, artifacts=handoff["artifacts"], finishedAt=supervisor.now())
    save()
    return result


def self_test():
    for name in ("test_run_build_task.py", "test_ci_topology.py"):
        code = subprocess.call([sys.executable, str(ROOT / "tests/build" / name)])
        if code:
            return code
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--repo", type=Path)
    parser.add_argument("--commit")
    parser.add_argument("--work", type=Path)
    parser.add_argument("--disk-budget", type=Path)
    parser.add_argument("--workflow", default=".github/workflows/cjk-build.yml")
    parser.add_argument("--jobs")
    parser.add_argument("--artifacts", type=Path)
    parser.add_argument("--reclaim-success", action="store_true")
    parser.add_argument("--results", type=Path)
    args = parser.parse_args(argv)
    code = self_test()
    if code or args.self_test:
        return code
    if any(value is None for value in (args.repo, args.commit, args.work, args.disk_budget)):
        parser.error("repo, commit, work and disk-budget are required")
    try:
        result = run_topology(args.repo, args.commit, args.work, args.disk_budget, args.workflow,
                              args.jobs.split(",") if args.jobs else None, args.artifacts, args.reclaim_success, args.results)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps({"state": result["state"], "result": str(args.work / "result.json")}))
    return 0 if result["state"] == "passed" else 1


if __name__ == "__main__":
    sys.exit(main())
