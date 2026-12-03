"""Check content-based stage reuse and reconstruction at the build boundary."""
from pathlib import Path
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import tempfile
import unittest
import sys
from unittest import mock

REPOSITORY = Path(__file__).resolve().parents[2]
STAMP = REPOSITORY / 'scripts/build-stamp.py'
stamp_spec = importlib.util.spec_from_file_location('build_stamp', STAMP)
stamp_module = importlib.util.module_from_spec(stamp_spec)
stamp_spec.loader.exec_module(stamp_module)
MAP = 'fonts/map/pdftex/updmap/pdftex.map'
LANGUAGES = {'zh-Hans': 'sc', 'zh-Hant': 'tc', 'ja': 'jp', 'ko': 'kr'}
ENGINE_OUTPUTS = ['build/xetex/xetex.js', 'build/xetex/xetex.wasm',
                  'build/xetex/native/gperf/bin/gperf']
ENGINE_OUTPUTS += ['build/xetex/native/texlive/texk/web2c/' + name for name in
                  ['tangle', 'tangleboot', 'ctangle', 'ctangleboot', 'tie', 'otangle',
                   'web2c/web2c', 'web2c/fixwrites', 'web2c/makecpool', 'web2c/splitup']]
ENGINE_OUTPUTS += ['build/xetex/native/texlive/libs/' + name for name in
                  ['icu/icu-build/bin/icupkg', 'icu/icu-build/bin/pkgdata', 'freetype2/ft-build/apinames']]
FMT_OUTPUTS = ['build/xetex/' + name for name in ['xelatex.fmt', 'xelatex.fmt.gz',
               'xelatex-fmt-source.ltx', 'xelatex-fmt-1.meta.json', 'xelatex-fmt-2.meta.json']]
PACKAGES = ['build/cjk/fonts-' + name + '.tar.gz' for name in ['zh-hans', 'zh-hant', 'ja', 'ko']]
DERIVED = ['closure/xetex-closure-list.txt', 'closure/xetex-core-paths.tsv', 'build/cjk/map-report.json',
           'build/cjk/xetex-closure-report.json', 'build/cjk/map-matrix-comparison.json']


class BuildStampTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='build-stamp-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.texlive = self.root / 'texlive'
        self.env = dict(os.environ, TEXKIT_BUILDER_IMAGE_ID='sha256:' + 'a' * 64,
                        TEXLIVE_ROOT=str(self.texlive))
        for path in ['docker/builder.Dockerfile', 'docker/requirements.txt', 'patches/xetex/input.patch',
                     'config/xetex/icu-data-keep.txt', 'config/xetex/other.txt',
                     'scripts/build-xetex.sh', 'scripts/build-cjk.sh', 'scripts/subset-cjk-fonts.py',
                     'scripts/build-xetex-fmt.mjs', 'scripts/check-fmt-preload.mjs',
                     'tests/xetex/texmf-view.mjs', 'tests/xetex/runtime.mjs', 'closure/fmt-font-redirect.tex',
                     'texlive/tlpkg/texlive.tlpdb', 'src/noto-cjk/font.otf', 'src/noto-cjk/LICENSE',
                     'src/unihan/Unihan.zip', 'src/engine-v2/texfiles.tar.gz', 'src/engine-v2/pdftocairo.js',
                     *ENGINE_OUTPUTS, *FMT_OUTPUTS, *PACKAGES, *DERIVED]:
            self.put(path, path.encode())
        self.put('config/xetex/fmt-options.json', b'{"preload":false}')
        self.put('texlive/tlpkg/texlive.tlpdb', b'\n\n'.join(b'name ' + name.encode() for name in
                 ['collection-langcjk', 'collection-langchinese', 'collection-langjapanese', 'collection-langkorean']))
        self.put('config/xetex/installed-state.json', json.dumps({MAP: {'sha256': self.sha(b'full-map\n'),
                 'transform': 'trim-font-map-v1'}}).encode())
        self.put('config/xetex/map-options.json', json.dumps({'path': MAP, 'sourceSha256': self.sha(b'full-map\n'),
                 'transform': 'trim-font-map-v1'}).encode())
        self.put('texlive/texmf-var/' + MAP, b'full-map\n')
        self.put('build/xetex/map-sources/pdftex.map', b'full-map\n')
        self.pristine()
        for language, suffix in LANGUAGES.items():
            for weight in ['Regular', 'Bold']:
                self.put(f'build/xetex/fonts/{language}/NotoSansCJK{suffix}-{weight}.otf', weight.encode())
        self.put('build/xetex/fonts/manifest.json', b'{}')
        for path in ENGINE_OUTPUTS[2:]:
            (self.root / path).chmod(0o755)
        shutil.copy2(REPOSITORY / 'tests/xetex/input-digest.mjs', self.root / 'tests/xetex/input-digest.mjs')
        pins = {}
        for name, key in [('texlive-source', 'texliveSourceCommit'), ('siglum', 'siglumCommit')]:
            directory = self.root / 'src' / name
            directory.mkdir()
            subprocess.run(['git', 'init', '-q', str(directory)], check=True)
            self.put('src/' + name + '/input', b'pinned source')
            subprocess.run(['git', '-C', str(directory), 'add', 'input'], check=True)
            subprocess.run(['git', '-C', str(directory), '-c', 'user.name=Fixture',
                            '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture'], check=True)
            pins[key] = subprocess.check_output(['git', '-C', str(directory), 'rev-parse', 'HEAD'], text=True).strip()
        self.put('toolchain.lock.json', json.dumps({'builderTexliveImage': 'texlive/texlive@sha256:' + 'b' * 64, **pins}).encode())
        subprocess.run(['git', 'init', '-q', str(self.root)], check=True)
        subprocess.run(['git', '-C', str(self.root), 'add', '--', 'scripts', 'tests', 'config', 'closure',
                        'docker', 'patches', 'toolchain.lock.json'], check=True)

    @staticmethod
    def sha(data):
        return hashlib.sha256(data).hexdigest()

    def put(self, relative, data):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def pristine(self):
        for path, data in [('tex/entry.sty', b'entry\n'), ('tex/latex/cancel/cancel.sty', b'unsupported\n')]:
            self.put('texlive/texmf-dist/' + path, data)
            self.put('build/xetex/texmf-view/' + path, data)
        self.put('build/xetex/texmf-view/' + MAP, b'full-map\n')
        self.put('build/xetex/texmf-view/ls-R', b'generated index')
        self.put('build/xetex/texmf-view.json', b'{"files":3,"excludedFonts":[]}\n')

    def command(self, operation, name, root=None, env=None):
        return subprocess.run(['python3', str(STAMP), '--root', str(root or self.root), operation, name],
                              env=env or self.env, text=True, capture_output=True)

    def write(self, name):
        result = self.command('write', name)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return json.loads((self.root / 'build/stamps' / (name + '.json')).read_text())

    def test_missing_stamp_is_not_current(self):
        self.assertEqual(self.command('current', 'engine').returncode, 1)

    def test_engine_inputs_accept_a_different_owner_without_changing_pins(self):
        configs = {name: (self.root / 'src' / name / '.git/config').read_bytes()
                   for name in ['texlive-source', 'siglum']}
        with mock.patch.dict(os.environ, self.env):
            before = stamp_module.inputs(self.root, 'engine', self.texlive)
        with mock.patch.dict(os.environ, dict(self.env, GIT_TEST_ASSUME_DIFFERENT_OWNER='1')):
            after = stamp_module.inputs(self.root, 'engine', self.texlive)
        self.assertEqual(after, before)
        lock = json.loads((self.root / 'toolchain.lock.json').read_text())
        for name, key in [('texlive-source', 'texliveSourceCommit'), ('siglum', 'siglumCommit')]:
            self.assertEqual(after[key], self.sha(lock[key].encode()))
            self.assertEqual((self.root / 'src' / name / '.git/config').read_bytes(), configs[name])

    def test_engine_git_trust_is_scoped_to_each_checked_source(self):
        real = subprocess.check_output
        with mock.patch.dict(os.environ, self.env), \
                mock.patch.object(stamp_module.subprocess, 'check_output', wraps=real) as calls:
            stamp_module.inputs(self.root, 'engine', self.texlive)
        self.assertEqual(len(calls.call_args_list), 2)
        for call, name in zip(calls.call_args_list, ['texlive-source', 'siglum']):
            command = call.args[0]
            source = str(self.root / 'src' / name)
            self.assertIn('-c', command)
            self.assertEqual(command[command.index('-c') + 1], 'safe.directory=' + source)
            self.assertEqual(command[command.index('-C') + 1], source)
            self.assertNotIn('safe.directory=*', command)

    def test_written_stamp_is_current(self):
        for name in ['engine', 'view', 'fonts', 'fmt']:
            with self.subTest(name=name):
                value = self.write(name)
                self.assertEqual(set(value), {'schemaVersion', 'name', 'inputs', 'outputs'})
                self.assertEqual(value['schemaVersion'], 1)
                self.assertEqual(value['name'], name)
                self.assertEqual(self.command('current', name).returncode, 0)

    def test_changed_or_missing_output_invalidates(self):
        for name, output in [('engine', ENGINE_OUTPUTS[0]), ('view', 'build/xetex/texmf-view/tex/entry.sty'),
                             ('fonts', 'build/xetex/fonts/ja/NotoSansCJKjp-Bold.otf'), ('fmt', FMT_OUTPUTS[0])]:
            if name == 'fmt': self.write('view')
            self.write(name)
            path = self.root / output
            original = path.read_bytes()
            path.write_bytes(original + b'changed')
            self.assertEqual(self.command('current', name).returncode, 1, output)
            path.unlink()
            self.assertEqual(self.command('current', name).returncode, 1, output)
            path.write_bytes(original)

    def test_schema_or_fixed_output_inventory_mismatch_invalidates(self):
        value = self.write('engine')
        path = self.root / 'build/stamps/engine.json'
        for change in ['schema', 'name', 'omitted-output', 'extra-output']:
            changed = json.loads(json.dumps(value))
            if change == 'schema': changed['schemaVersion'] = 2
            if change == 'name': changed['name'] = 'fmt'
            if change == 'omitted-output': changed['outputs'].pop(ENGINE_OUTPUTS[1])
            if change == 'extra-output': changed['outputs']['build/xetex/unrelated'] = '0' * 64
            path.write_text(json.dumps(changed))
            self.assertEqual(self.command('current', 'engine').returncode, 1, change)

    def test_missing_fmt_gzip_invalidates(self):
        self.write('view')
        self.write('fmt')
        (self.root / 'build/xetex/xelatex.fmt.gz').unlink()
        self.assertEqual(self.command('current', 'fmt').returncode, 1)

    def test_failed_write_invalidates_old_stamp(self):
        self.write('engine')
        (self.root / ENGINE_OUTPUTS[1]).unlink()
        self.assertEqual(self.command('write', 'engine').returncode, 1)
        self.assertFalse((self.root / 'build/stamps/engine.json').exists())

    def test_each_input_change_invalidates(self):
        inputs = {
            'engine': ['toolchain.lock.json', 'docker/builder.Dockerfile', 'docker/requirements.txt',
                       'patches/xetex/input.patch', 'config/xetex/icu-data-keep.txt',
                       'scripts/build-xetex.sh', 'scripts/build-cjk.sh'],
            'view': ['texlive/tlpkg/texlive.tlpdb', 'config/xetex/other.txt', 'tests/xetex/texmf-view.mjs'],
            'fonts': ['src/noto-cjk/font.otf', 'src/noto-cjk/LICENSE', 'src/unihan/Unihan.zip',
                      'scripts/subset-cjk-fonts.py', 'config/xetex/other.txt', 'toolchain.lock.json'],
            'fmt': ['build/xetex/xetex.js', 'build/xetex/xetex.wasm',
                    'build/xetex/fonts/ja/NotoSansCJKjp-Bold.otf', 'closure/fmt-font-redirect.tex',
                    'config/xetex/other.txt', 'scripts/build-xetex-fmt.mjs',
                    'scripts/check-fmt-preload.mjs', 'tests/xetex/runtime.mjs'],
        }
        self.write('view')
        for name, paths in inputs.items():
            self.write(name)
            for relative in paths:
                with self.subTest(name=name, path=relative):
                    path = self.root / relative
                    before = path.read_bytes()
                    path.write_bytes(before + b'\n')
                    self.assertEqual(self.command('current', name).returncode, 1, relative)
                    path.write_bytes(before)
        for name in ['engine', 'fonts', 'fmt']:
            env = dict(self.env, TEXKIT_BUILDER_IMAGE_ID='sha256:' + 'c' * 64)
            self.assertEqual(self.command('current', name, env=env).returncode, 1, name)
        lock = self.root / 'toolchain.lock.json'
        before = lock.read_bytes()
        changed = json.loads(before)
        changed['builderTexliveImage'] = 'texlive/texlive@sha256:' + 'c' * 64
        lock.write_text(json.dumps(changed))
        self.assertEqual(self.command('current', 'view').returncode, 1)
        lock.write_bytes(before)
        other = self.root / 'other-mount'
        shutil.copytree(self.root, other, ignore=shutil.ignore_patterns('other-mount'))
        self.assertEqual(self.command('current', 'engine', root=other).returncode, 1)

    def test_new_source_file_invalidates_font_inputs(self):
        self.write('fonts')
        self.put('src/noto-cjk/added.otf', b'new source')
        self.assertEqual(self.command('current', 'fonts').returncode, 1)

    def derived(self):
        self.write('view')
        self.write('fmt')
        before_rows = [(MAP, b'full-map\n'), ('tex/entry.sty', b'entry\n'),
                       ('tex/latex/cancel/cancel.sty', b'unsupported\n')]
        after_rows = [(MAP, b'trimmed-map\n'), ('tex/entry.sty', b'entry\n')]
        def digest_rows(rows):
            return self.sha(''.join(path + '\t' + self.sha(data) + '\n' for path, data in rows).encode())
        (self.root / 'build/xetex/texmf-view/tex/latex/cancel/cancel.sty').unlink()
        self.put('build/xetex/texmf-view/' + MAP, b'trimmed-map\n')
        code = '''import {pathToFileURL} from 'node:url';
const {deriveInputKey} = await import(pathToFileURL(process.argv[1]));
console.log(JSON.stringify(await deriveInputKey(process.argv[2], process.argv[3])));'''
        key = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', code,
                         str(self.root / 'tests/xetex/input-digest.mjs'), str(self.root), str(self.texlive)], env=self.env, text=True))
        record = {'schemaVersion': 1, 'inputKey': key['key'], 'parts': key['parts'],
                  'viewBefore': digest_rows(before_rows), 'viewAfter': digest_rows(after_rows),
                  'outputs': {path: self.sha((self.root / path).read_bytes()) for path in DERIVED}}
        self.put('build/cjk/derive-record.json', json.dumps(record).encode())

    def test_derived_view_matches_pristine_stamp_but_partial_view_does_not(self):
        self.derived()
        for name in ['view', 'fmt']:
            self.assertEqual(self.command('current', name).returncode, 0, name)
        self.put('build/xetex/texmf-view/' + MAP, b'unknown intermediate map')
        for name in ['view', 'fmt']:
            self.assertEqual(self.command('current', name).returncode, 1, name)

    def test_derived_record_must_cover_current_inputs_and_all_outputs(self):
        self.derived()
        path = self.root / 'build/cjk/derive-record.json'
        before = path.read_bytes()
        for change in ['input', 'before', 'missing-output', 'changed-output']:
            record = json.loads(before)
            if change == 'input': record['inputKey'] = '0' * 64
            if change == 'before': record['viewBefore'] = '0' * 64
            if change == 'missing-output': record['outputs'].pop(DERIVED[2])
            if change == 'changed-output': record['outputs'][DERIVED[2]] = '0' * 64
            path.write_text(json.dumps(record))
            self.assertEqual(self.command('current', 'view').returncode, 1, change)
        path.write_bytes(before)
        self.put(DERIVED[2], b'changed report')
        self.assertEqual(self.command('current', 'view').returncode, 1)

    def test_write_refuses_derived_and_partial_views(self):
        self.derived()
        self.assertEqual(self.command('write', 'view').returncode, 1)
        self.pristine()
        (self.root / 'build/xetex/texmf-view/tex/entry.sty').unlink()
        self.assertEqual(self.command('write', 'view').returncode, 1)

    def test_links_cannot_supply_stamp_inputs_or_outputs(self):
        self.write('engine')
        path = self.root / ENGINE_OUTPUTS[0]
        original = path.read_bytes()
        path.unlink()
        path.symlink_to(self.put('outside.js', original))
        self.assertEqual(self.command('current', 'engine').returncode, 1)

    def test_non_executable_native_output_invalidates(self):
        self.write('engine')
        (self.root / ENGINE_OUTPUTS[2]).chmod(0o644)
        self.assertEqual(self.command('current', 'engine').returncode, 1)

    def build_fixture(self):
        shutil.copy2(REPOSITORY / 'scripts/build-cjk.sh', self.root / 'scripts/build-cjk.sh')
        shutil.copy2(STAMP, self.root / 'scripts/build-stamp.py')
        # Keep the orchestration real, substituting only expensive producers.
        engine = '''#!/usr/bin/env bash
set -euo pipefail
for path in build/xetex/native build/xetex/wasm build/xetex/icu-trim; do
  [[ ! -e "$path" ]] || { echo "configured objects were reused: $path" >&2; exit 91; }
done
[[ -f build/em-cache/keep ]] || exit 92
printf 'engine\\n' >> build/events
'''
        for path in ENGINE_OUTPUTS:
            engine += f'mkdir -p "{Path(path).parent}"\nprintf output > "{path}"\n'
            if path in ENGINE_OUTPUTS[2:]:
                engine += f'chmod 755 "{path}"\n'
        self.put('scripts/build-xetex.sh', engine.encode())
        executable = self.root / 'bin'
        executable.mkdir()
        python = self.put('bin/python3', (f'#!/usr/bin/env bash\ncase "$1" in\n'
            'scripts/subset-cjk-fonts.py)\n'
            '  printf "fonts\\n" >> build/events\n'
            '  for path in ' + ' '.join(PACKAGES) + '; do\n'
            '    [[ -f "$path" ]] || printf "%s" "$path" > "$path"\n'
            '  done\n'
            '  exit 0 ;;\n'
            'scripts/scan-artifacts.py|tests/xetex/test_core_inputs.py) exit 0 ;;\n'
            f'esac\nexec "{sys.executable}" "$@"\n').encode())
        node = self.put('bin/node', ('''#!/usr/bin/env bash
case "$1" in
tests/xetex/texmf-view.mjs)
  printf 'view\\n' >> build/events
  mkdir -p build/xetex/texmf-view/tex/latex/cancel
  printf 'unsupported\\n' > build/xetex/texmf-view/tex/latex/cancel/cancel.sty
  printf 'full-map\\n' > build/xetex/texmf-view/fonts/map/pdftex/updmap/pdftex.map
  exit 0 ;;
scripts/build-xetex-fmt.mjs)
  [[ -f build/xetex/texmf-view/tex/latex/cancel/cancel.sty ]] || exit 93
  [[ $(cat build/xetex/texmf-view/fonts/map/pdftex/updmap/pdftex.map) == full-map ]] || exit 94
  printf 'fmt\\n' >> build/events
  printf restored > build/xetex/xelatex.fmt.gz
  exit 0 ;;
tests/xetex/version.mjs|scripts/derive-xetex-closure.mjs|scripts/build-xetex-worker.mjs|scripts/make-cjk-manifest.mjs) exit 0 ;;
esac
exec "''' + shutil.which('node') + '''" "$@"
''').encode())
        python.chmod(0o755)
        node.chmod(0o755)
        self.put('scripts/pack-xetex-closure.sh', b'exit 0\n')
        self.put('build/em-cache/keep', b'preseeded ports')
        self.env['PATH'] = str(executable) + os.pathsep + os.environ['PATH']

    def test_fmt_input_drift_rebuilds_from_pristine_view(self):
        self.build_fixture()
        self.derived()
        self.write('fonts')
        (self.root / 'build/xetex/xelatex.fmt.gz').unlink()
        result = subprocess.run(['bash', 'scripts/build-cjk.sh', 'assets'], cwd=self.root,
                                env=self.env, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('[skip] view (stamp current)', result.stdout)
        self.assertEqual((self.root / 'build/events').read_text().splitlines(), ['view', 'fmt'])
        self.assertEqual(self.command('current', 'fmt').returncode, 0)

    def test_engine_invalidation_does_not_reuse_configured_objects(self):
        self.build_fixture()
        self.write('engine')
        for path in ['native/config.cache', 'wasm/texlive/Makefile', 'icu-trim/old.a']:
            self.put('build/xetex/' + path, b'old configuration')
        self.put('patches/xetex/input.patch', b'changed patch')
        result = subprocess.run(['bash', 'scripts/build-cjk.sh', 'engine'], cwd=self.root,
                                env=self.env, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual((self.root / 'build/events').read_text().splitlines(), ['engine'])
        self.assertEqual((self.root / 'build/em-cache/keep').read_bytes(), b'preseeded ports')
        self.assertEqual(self.command('current', 'engine').returncode, 0)

    def test_stage_refuses_linked_build_ancestors_before_cleanup(self):
        self.build_fixture()
        self.put('build/xetex/native/keep', b'outside stage')
        external = self.root / 'linked-target'
        (self.root / 'build/xetex').rename(external)
        (self.root / 'build/xetex').symlink_to(external, target_is_directory=True)
        result = subprocess.run(['bash', 'scripts/build-cjk.sh', 'engine'], cwd=self.root,
                                env=self.env, text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual((external / 'native/keep').read_bytes(), b'outside stage')

    def test_missing_font_package_rebuilds_before_derived_view_validation(self):
        self.build_fixture()
        self.write('engine')
        self.derived()
        self.write('fonts')
        (self.root / PACKAGES[-1]).unlink()
        result = subprocess.run(['bash', 'scripts/build-cjk.sh', 'all'], cwd=self.root,
                                env=self.env, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        for name in ['engine', 'view', 'fmt']:
            self.assertIn(f'[skip] {name} (stamp current)', result.stdout)
        self.assertNotIn('[skip] fonts', result.stdout)
        self.assertEqual((self.root / 'build/events').read_text().splitlines(), ['fonts', 'fonts'])
        self.assertEqual(self.command('current', 'view').returncode, 0)
        self.assertEqual(self.command('current', 'fmt').returncode, 0)


if __name__ == '__main__':
    unittest.main()
