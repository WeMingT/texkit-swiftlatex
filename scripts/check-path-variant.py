#!/usr/bin/env python3
"""Rebuild path-sensitive outputs at an independent mount and compare bytes."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import time

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('path_topology', Path(__file__).with_name('run-ci-topology.py'))
topology = importlib.util.module_from_spec(spec)
spec.loader.exec_module(topology)
supervisor = topology.supervisor
DEFAULT_MOUNT = '/src/texkit-swiftlatex'
VARIANT_MOUNT = '/src/texkit-swiftlatex-path-variant'
ASSETS = ('xetex.worker.js', 'xetex.wasm', 'xelatex.fmt.gz', 'texfiles-xetex.tar.gz',
          'fonts-zh-hans.tar.gz', 'fonts-zh-hant.tar.gz', 'fonts-ja.tar.gz', 'fonts-ko.tar.gz')
ENGINE = ('build/xetex/xetex.js', 'build/xetex/xetex.wasm')
WORKFLOW = '.github/workflows/cjk-build.yml'


def compare_outputs(reference: Path, built: Path, names: list[str]) -> list[str]:
    different = []
    for name in names:
        left = topology.checked_path(reference, name)
        right = topology.checked_path(built, name)
        if not left.is_file() or not right.is_file() or left.read_bytes() != right.read_bytes():
            different.append(name)
    return different


def build_commands():
    return [
        ['bash', 'scripts/in-builder.sh', '--mount', VARIANT_MOUNT, '--', 'bash', 'scripts/fetch-sources.sh'],
        ['bash', 'scripts/in-builder.sh', '--mount', VARIANT_MOUNT, '--network', 'none', '--',
         'bash', 'scripts/build-cjk.sh', 'path-variant']]


def verify_reference(reference, commit):
    reference = Path(reference).absolute()
    result = json.loads(topology.checked_path(reference, 'result.json').read_text())
    if (result.get('schemaVersion') != 1 or result.get('state') != 'passed' or result.get('kind') != 'cold'
            or result.get('commit') != commit or result.get('workflow') != WORKFLOW):
        raise ValueError('reference must be the matching successful cold workflow')
    jobs = result.get('jobs', [])
    active = [job for job in jobs if job.get('id') != 'publish']
    if (len(active) != 3 or {job.get('id') for job in active} != {'engine', 'assets', 'gates'}
            or any(job.get('state') != 'passed' for job in active)):
        raise ValueError('reference is missing a successful build job')
    store = topology.checked_path(reference, 'artifacts')
    handoff = json.loads(topology.checked_path(store, 'handoff.json').read_text())
    names = {'cjk-engine': 'engine', 'cjk-staged-assets': 'assets', 'cjk-assets': 'gates'}
    if (handoff.get('commit') != commit or handoff.get('workflow') != WORKFLOW
            or handoff.get('artifacts') != result.get('artifacts')
            or set(handoff.get('artifacts', {})) != set(names)):
        raise ValueError('reference handoff identity or coverage differs')
    for name, producer in names.items():
        if handoff['artifacts'][name].get('job') != producer:
            raise ValueError('reference handoff producer differs')
    topology.verify_handoff(store, handoff, names)
    assets = topology.checked_path(store, 'cjk-assets')
    raw = topology.checked_path(assets, 'cjk-manifest.json').read_bytes()
    manifest = json.loads(raw)
    if ([asset.get('name') for asset in manifest.get('assets', [])] != list(ASSETS)
            or {path.name for path in assets.iterdir()} != set(ASSETS) | {'cjk-manifest.json'}):
        raise ValueError('reference asset inventory differs')
    for asset in manifest['assets']:
        path = topology.checked_path(assets, asset['name'])
        if path.stat().st_size != asset.get('bytes') or topology.digest(path) != asset.get('sha256'):
            raise ValueError('reference asset bytes differ: ' + asset['name'])
    engine = {}
    archive = topology.checked_path(store, 'cjk-engine/cjk-engine.tar.gz')
    with tarfile.open(archive, 'r:gz') as tar:
        members = tar.getmembers()
        for name in ENGINE:
            matched = [member for member in members if member.name == name]
            if len(matched) != 1 or not matched[0].isfile():
                raise ValueError('reference engine member missing or ambiguous: ' + name)
            engine[name] = tar.extractfile(matched[0]).read()
    return {'assets': assets, 'manifestBytes': raw, 'engine': engine}


def run_variant(repo, commit, work, reference, disk_budget):
    repo, work, reference = Path(repo).absolute(), Path(work).absolute(), Path(reference).absolute()
    if (not re.fullmatch(r'[0-9a-f]{40}', commit) or work.exists() or work.resolve() != work
            or repo.resolve() != repo or work.is_relative_to(repo) or repo.is_relative_to(work)
            or work.is_relative_to(reference) or reference.is_relative_to(work)):
        raise ValueError('independent work directory or source identity is invalid')
    validated = verify_reference(reference, commit)
    committed_manifest = subprocess.check_output(['git', '-C', str(repo), 'show', commit + ':release/cjk-manifest.json'])
    if committed_manifest != validated['manifestBytes']:
        raise ValueError('reference manifest differs from the committed source')
    initial = supervisor.check_budget(disk_budget, 'path-variant')
    work.mkdir(parents=True)
    state = {'schemaVersion': 1, 'commit': commit, 'state': 'running', 'kind': 'path-variant',
             'reference': str(reference), 'defaultMount': DEFAULT_MOUNT, 'variantMount': VARIANT_MOUNT,
             'startedAt': supervisor.now(), 'steps': [], **supervisor.process_identity(os.getpid())}
    def save():
        state['updatedAt'] = supervisor.now()
        supervisor.atomic_json(work / 'status.json', state)
    started = time.monotonic()
    tree = work / 'tree'
    try:
        state['phase'] = 'checkout'
        save()
        topology.clone_tree(repo, commit, tree)
        env = {key: value for key, value in os.environ.items()
               if not key.startswith(('TEXKIT_CACHE', 'TEXKIT_REBUILD', 'XETEX_JOBS'))}
        env.update(TEXKIT_SOURCE_COMMIT=commit, CI='true', GITHUB_ACTIONS='true')
        for phase, command in zip(('fetch', 'build'), build_commands()):
            state['phase'] = phase
            save()
            remaining = [{'path': volume['path'], 'peakAdditionalBytes': max(0, volume['peakAdditionalBytes'] -
                         max(0, volume['availableBytes'] - supervisor.available_bytes(volume['path'])))}
                         for volume in initial]
            code = supervisor.supervise(command, tree, env, work / 'steps' / phase, 'path-variant',
                                        {'phases': {'path-variant': remaining}})
            step = json.loads((work / 'steps' / phase / 'status.json').read_text())
            state['steps'].append({'phase': phase, 'status': step})
            save()
            if code:
                raise RuntimeError(phase + ' failed: ' + str(step.get('reason')))
        state['phase'] = 'compare'
        save()
        different = compare_outputs(validated['assets'], tree / 'build/cjk', [*ASSETS, 'cjk-manifest.json'])
        for name, data in validated['engine'].items():
            path = topology.checked_path(tree, name)
            if not path.is_file() or path.read_bytes() != data:
                different.append(name)
        if different:
            raise ValueError('independent-path output bytes differ: ' + ', '.join(different))
        state['compared'] = {name: {'bytes': path.stat().st_size, 'sha256': topology.digest(path)}
                             for name, path in [(name, tree / 'build/cjk' / name) for name in [*ASSETS, 'cjk-manifest.json']]
                             + [(name, tree / name) for name in ENGINE]}
        state.update(state='passed', phase='complete', different=[])
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, tarfile.TarError) as error:
        state.update(state='blocked', reason=str(error))
    state.update(seconds=time.monotonic() - started, finishedAt=supervisor.now())
    save()
    supervisor.atomic_json(work / 'result.json', state)
    return state


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', required=True, type=Path)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--work', required=True, type=Path)
    parser.add_argument('--reference', required=True, type=Path)
    parser.add_argument('--disk-budget', required=True, type=Path)
    args = parser.parse_args()
    try:
        result = run_variant(args.repo, args.commit, args.work, args.reference, args.disk_budget)
    except (OSError, ValueError, subprocess.SubprocessError, tarfile.TarError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(result['state'] + ': independent mount comparison')
    return 0 if result['state'] == 'passed' else 1


if __name__ == '__main__':
    sys.exit(main())
