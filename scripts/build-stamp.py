#!/usr/bin/env python3
"""Validate content-based build-stage stamps in the pinned builder."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ['build/xetex/xetex.js', 'build/xetex/xetex.wasm', 'build/xetex/native/gperf/bin/gperf']
ENGINE += ['build/xetex/native/texlive/texk/web2c/' + name for name in
           ['tangle', 'tangleboot', 'ctangle', 'ctangleboot', 'tie', 'otangle',
            'web2c/web2c', 'web2c/fixwrites', 'web2c/makecpool', 'web2c/splitup']]
ENGINE += ['build/xetex/native/texlive/libs/' + name for name in
           ['icu/icu-build/bin/icupkg', 'icu/icu-build/bin/pkgdata', 'freetype2/ft-build/apinames']]
FMT = ['build/xetex/' + name for name in ['xelatex.fmt', 'xelatex.fmt.gz',
       'xelatex-fmt-source.ltx', 'xelatex-fmt-1.meta.json', 'xelatex-fmt-2.meta.json']]
FONTS = ['build/xetex/fonts/manifest.json'] + [
    f'build/xetex/fonts/{language}/NotoSansCJK{suffix}-{weight}.otf'
    for language, suffix in [('zh-Hans', 'sc'), ('zh-Hant', 'tc'), ('ja', 'jp'), ('ko', 'kr')]
    for weight in ['Regular', 'Bold']]
PACKAGES = ['build/cjk/fonts-' + name + '.tar.gz' for name in ['zh-hans', 'zh-hant', 'ja', 'ko']]
VIEW = 'build/xetex/texmf-view'
VIEW_OUTPUTS = [VIEW, 'build/xetex/texmf-view.json', 'build/xetex/map-sources/pdftex.map']


def sha(data):
    return hashlib.sha256(data).hexdigest()


def checked(path, directory=False):
    for parent in [path, *path.parents]:
        if parent.is_symlink():
            raise ValueError(f'symbolic link in stamp path: {parent}')
    info = path.stat()
    if not (stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)):
        raise ValueError(f'not a {"directory" if directory else "regular file"}: {path}')
    return path


def file_hash(path):
    digest = hashlib.sha256()
    with checked(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def tree_hash(path):
    checked(path, directory=True)
    rows = []
    for directory, dirs, names in os.walk(path, followlinks=False):
        for name in dirs:
            checked(Path(directory) / name, directory=True)
        for name in names:
            source = Path(directory) / name
            relative = source.relative_to(path).as_posix()
            if any(char in relative for char in '\t\r\n\\'):
                raise ValueError('unsafe stamp path')
            rows.append((relative, file_hash(source)))
    if not rows:
        raise ValueError(f'empty stamp input tree: {path}')
    return sha(''.join(f'{name}\t{digest}\n' for name, digest in sorted(rows)).encode())


def node_digest(root, texlive, operation, pristine=None):
    checked(root / 'tests/xetex/input-digest.mjs')
    checked(root / VIEW, directory=True)
    code = '''import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
const [module, root, tl, operation, pristine] = process.argv.slice(1);
const {viewDigest, pristineView, deriveInputKey, reuseDecision, DERIVE_OUTPUTS, fileSha256} =
  await import(pathToFileURL(module));
const actual = await viewDigest(root);
if (operation === 'write') {
  const expected = await pristineView(root, tl);
  assert.equal(actual, expected, 'view is not pristine');
} else if (actual !== pristine) {
  const record = JSON.parse(await readFile(join(root, 'build/cjk/derive-record.json')));
  const input = await deriveInputKey(root, tl);
  const outputs = {};
  for (const path of DERIVE_OUTPUTS) outputs[path] = await fileSha256(join(root, path));
  assert.equal(record.viewBefore, pristine, 'derivation pristine digest differs');
  assert.deepEqual(record.parts, input.parts, 'derivation input inventory differs');
  assert.equal(reuseDecision(record, {key: input.key, view: actual, outputs}).action,
    'reuse', 'view has no complete current derivation record');
}
console.log(JSON.stringify(actual));'''
    result = subprocess.run(['node', '--input-type=module', '-e', code,
                             str(root / 'tests/xetex/input-digest.mjs'), str(root), str(texlive),
                             operation, pristine or ''], text=True, capture_output=True)
    if result.returncode:
        raise ValueError(result.stderr.strip())
    return json.loads(result.stdout)


def inputs(root, name, texlive):
    lock = json.loads(checked(root / 'toolchain.lock.json').read_text())
    result = {}
    def files(*paths):
        for path in paths:
            result[path] = file_hash(root / path)
    def trees(*paths):
        for path in paths:
            result[path] = tree_hash(root / path)
    if name in ['engine', 'fonts', 'fmt']:
        identity = os.environ.get('TEXKIT_BUILDER_IMAGE_ID', '')
        if not re.fullmatch(r'sha256:[0-9a-f]{64}', identity) or os.environ.get('TEXKIT_BUILDER_IMAGE_KIND', 'builder') != 'builder':
            raise ValueError('actual builder image identity is missing')
        result['builderImage'] = sha(identity.encode())
    if name == 'engine':
        result['mountPath'] = sha(str(root).encode())
        files('toolchain.lock.json', 'docker/builder.Dockerfile', 'docker/requirements.txt',
              'config/xetex/icu-data-keep.txt', 'scripts/build-xetex.sh', 'scripts/build-cjk.sh')
        trees('patches/xetex')
        # Build-generated source changes are intentional. Verify the source
        # pins without hashing or resetting those working trees.
        for directory, key in [('texlive-source', 'texliveSourceCommit'), ('siglum', 'siglumCommit')]:
            source = checked(root / 'src' / directory, directory=True)
            revision = subprocess.check_output(
                ['git', '-c', 'safe.directory=' + str(source),
                 '-C', str(source), 'rev-parse', 'HEAD'], text=True).strip()
            if revision != lock[key]:
                raise ValueError(f'source pin differs: {directory}')
            result[key] = sha(revision.encode())
    elif name == 'view':
        identity = lock['builderTexliveImage']
        if not re.fullmatch(r'[^\s]+@sha256:[0-9a-f]{64}', identity):
            raise ValueError('TeX Live image is not digest-pinned')
        result['texliveImage'] = sha(identity.encode())
        result['texlive.tlpdb'] = file_hash(texlive / 'tlpkg/texlive.tlpdb')
        files('tests/xetex/texmf-view.mjs')
        trees('config/xetex')
    elif name == 'fonts':
        files('scripts/subset-cjk-fonts.py', 'toolchain.lock.json')
        trees('src/noto-cjk', 'src/unihan', 'config/xetex')
    elif name == 'fmt':
        files(*ENGINE[:2], 'closure/fmt-font-redirect.tex', 'scripts/build-xetex-fmt.mjs',
              'scripts/check-fmt-preload.mjs', 'tests/xetex/runtime.mjs')
        trees('config/xetex', 'build/xetex/fonts')
        view = validate(root, 'view', texlive)
        result['pristineView'] = view['outputs'][VIEW]
    return result


def outputs(root, name):
    paths = {'engine': ENGINE, 'fonts': FONTS + PACKAGES, 'fmt': FMT, 'view': VIEW_OUTPUTS[1:]}[name]
    if name == 'engine' and any(not os.access(checked(root / path), os.X_OK) for path in ENGINE[2:]):
        raise ValueError('native output is not executable')
    if name == 'fonts':
        directory = checked(root / 'build/xetex/fonts', directory=True)
        actual = {str(path.relative_to(root)) for path in directory.rglob('*') if not path.is_dir()}
        if actual != set(FONTS):
            raise ValueError('font output inventory differs')
    return {path: file_hash(root / path) for path in paths}


def validate(root, name, texlive):
    value = json.loads(checked(root / f'build/stamps/{name}.json').read_text())
    if (not isinstance(value, dict) or set(value) != {'schemaVersion', 'name', 'inputs', 'outputs'}
            or type(value['schemaVersion']) is not int or value['schemaVersion'] != 1 or value['name'] != name):
        raise ValueError('stamp schema or stage name differs')
    expected_inputs = inputs(root, name, texlive)
    expected_outputs = outputs(root, name)
    if name == 'view':
        pristine = value.get('outputs', {}).get(VIEW) if isinstance(value.get('outputs'), dict) else None
        if not isinstance(pristine, str) or not re.fullmatch(r'[0-9a-f]{64}', pristine):
            raise ValueError('pristine view digest missing')
        # Check inputs before accepting any derived state.
        if value['inputs'] != expected_inputs:
            raise ValueError('stamp input inventory or hashes differ')
        node_digest(root, texlive, 'current', pristine)
        expected_outputs[VIEW] = pristine
    if value['inputs'] != expected_inputs or value['outputs'] != expected_outputs:
        raise ValueError('stamp input/output inventory or hashes differ')
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('operation', choices=['current', 'write'])
    parser.add_argument('name', choices=['engine', 'view', 'fonts', 'fmt'])
    args = parser.parse_args()
    root = args.root.absolute()
    texlive = Path(os.environ.get('TEXLIVE_ROOT', str(Path.home() / 'texlive/2025'))).absolute()
    temporary = None
    try:
        checked(root, directory=True)
        destination = root / f'build/stamps/{args.name}.json'
        if args.operation == 'current':
            validate(root, args.name, texlive)
        else:
            if destination.exists() or destination.is_symlink():
                checked(destination).unlink()
            value = {'schemaVersion': 1, 'name': args.name, 'inputs': inputs(root, args.name, texlive),
                     'outputs': outputs(root, args.name)}
            if args.name == 'view':
                value['outputs'][VIEW] = node_digest(root, texlive, 'write')
            destination.parent.mkdir(parents=True, exist_ok=True)
            checked(destination.parent, directory=True)
            with tempfile.NamedTemporaryFile(mode='w', dir=destination.parent, prefix=f'.{args.name}-', delete=False) as stream:
                temporary = Path(stream.name)
                json.dump(value, stream, sort_keys=True, indent=2)
                stream.write('\n')
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, destination)
        print(f'{args.operation} {args.name}: verified')
        return 0
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print(f'{args.operation} {args.name}: {error}', file=sys.stderr)
        return 1
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


if __name__ == '__main__':
    sys.exit(main())
