"""Check independent-path comparison and committed-map packaging."""
from pathlib import Path
import hashlib
import importlib.util
import io
import json
import re
import shlex
import shutil
import subprocess
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
NAMES = ['xetex.worker.js', 'xetex.wasm', 'xelatex.fmt.gz', 'texfiles-xetex.tar.gz',
         'fonts-zh-hans.tar.gz', 'fonts-zh-hant.tar.gz', 'fonts-ja.tar.gz', 'fonts-ko.tar.gz']
COMMIT = 'a' * 40


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


variant = load('path_variant', ROOT / 'scripts/check-path-variant.py') if (ROOT / 'scripts/check-path-variant.py').exists() else None
topology = load('variant_topology_fixture', ROOT / 'scripts/run-ci-topology.py')
core = load('variant_map_fixture', ROOT / 'tests/xetex/test_core_inputs.py')


class PathVariantTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='path-variant-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)

    def checker(self):
        self.assertIsNotNone(variant, 'the independent-path checker is missing')
        return variant

    def pair(self):
        first, second = self.root / 'first', self.root / 'second'
        first.mkdir()
        second.mkdir()
        for path in [first / 'input', second / 'input']:
            path.write_bytes(b'identical bytes\n')
        return first, second

    def test_identical_outputs_report_nothing(self):
        first, second = self.pair()
        self.assertEqual(self.checker().compare_outputs(first, second, ['input']), [])

    def test_byte_difference_is_reported(self):
        first, second = self.pair()
        (second / 'input').write_bytes(b'different bytes\n')
        self.assertEqual(self.checker().compare_outputs(first, second, ['input']), ['input'])

    def test_missing_file_is_reported(self):
        first, second = self.pair()
        (second / 'input').unlink()
        self.assertEqual(self.checker().compare_outputs(first, second, ['input']), ['input'])

    def test_mount_path_differs_from_default_and_is_used_for_both_commands(self):
        commands = self.checker().build_commands()
        mounts = [command[command.index('--mount') + 1] for command in commands]
        self.assertEqual(len(mounts), 2)
        self.assertEqual(mounts[0], mounts[1])
        self.assertNotEqual(len(mounts[0]), len('/src/texkit-swiftlatex'))
        self.assertNotIn('--network', commands[0])
        self.assertEqual(commands[1][commands[1].index('--network') + 1], 'none')
        self.assertEqual(commands[1][-1], 'path-variant')

    def reference(self):
        ref = self.root / 'reference'
        store = ref / 'artifacts'
        assets = store / 'cjk-assets'
        assets.mkdir(parents=True)
        manifest = {'assets': []}
        for name in NAMES:
            data = name.encode()
            (assets / name).write_bytes(data)
            manifest['assets'].append({'name': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
        (assets / 'cjk-manifest.json').write_text(json.dumps(manifest))
        engine = store / 'cjk-engine'
        engine.mkdir()
        with tarfile.open(engine / 'cjk-engine.tar.gz', 'w:gz') as tar:
            for name in ['build/xetex/xetex.js', 'build/xetex/xetex.wasm']:
                data = name.encode()
                item = tarfile.TarInfo(name)
                item.size = len(data)
                tar.addfile(item, io.BytesIO(data))
        staged = store / 'cjk-staged-assets'
        staged.mkdir()
        with tarfile.open(staged / 'cjk-staged-assets.tar.gz', 'w:gz'):
            pass
        records = {name: topology.artifact_record(store / name, name, job, files) for name, job, files in [
            ('cjk-assets', 'gates', NAMES + ['cjk-manifest.json']),
            ('cjk-engine', 'engine', ['cjk-engine.tar.gz']),
            ('cjk-staged-assets', 'assets', ['cjk-staged-assets.tar.gz'])]}
        result = {'schemaVersion': 1, 'state': 'passed', 'kind': 'cold', 'commit': COMMIT,
                  'workflow': '.github/workflows/cjk-build.yml', 'artifacts': records,
                  'jobs': [{'id': name, 'state': 'passed'} for name in ['engine', 'assets', 'gates']]}
        (ref / 'result.json').write_text(json.dumps(result))
        (store / 'handoff.json').write_text(json.dumps({'schemaVersion': 1, 'commit': COMMIT,
            'workflow': result['workflow'], 'artifacts': records}))
        return ref, result

    def test_requires_successful_matching_cold_cjk_reference(self):
        ref, result = self.reference()
        self.checker().verify_reference(ref, COMMIT)
        for patch in [{'kind': 'diagnostic'}, {'state': 'running'}, {'commit': 'b' * 40},
                      {'workflow': '.github/workflows/pdftex-build.yml'}, {'jobs': result['jobs'][:-1]}]:
            with self.subTest(patch=patch):
                (ref / 'result.json').write_text(json.dumps({**result, **patch}))
                with self.assertRaises(ValueError):
                    self.checker().verify_reference(ref, COMMIT)

    def test_reference_rejects_changed_artifact_bytes(self):
        ref, result = self.reference()
        (ref / 'artifacts/cjk-assets/xetex.wasm').write_bytes(b'changed')
        with self.assertRaises(ValueError):
            self.checker().verify_reference(ref, COMMIT)

    def test_reference_rejects_ambiguous_engine_member(self):
        ref, result = self.reference()
        archive = ref / 'artifacts/cjk-engine/cjk-engine.tar.gz'
        with tarfile.open(archive, 'w:gz') as tar:
            for name in ['build/xetex/xetex.js', 'build/xetex/xetex.wasm', 'build/xetex/xetex.js']:
                item = tarfile.TarInfo(name)
                item.size = 1
                tar.addfile(item, io.BytesIO(b'x'))
        record = topology.artifact_record(archive.parent, 'cjk-engine', 'engine', [archive.name])
        result['artifacts']['cjk-engine'] = record
        (ref / 'result.json').write_text(json.dumps(result))
        handoff = json.loads((ref / 'artifacts/handoff.json').read_text())
        handoff['artifacts']['cjk-engine'] = record
        (ref / 'artifacts/handoff.json').write_text(json.dumps(handoff))
        with self.assertRaises(ValueError):
            self.checker().verify_reference(ref, COMMIT)

    def map_fixture(self):
        fixture = core.CoreInputTests()
        fixture.directory = self.root
        root, members = fixture.generated_map_fixture()
        (root / 'scripts').mkdir()
        (root / 'tests/xetex').mkdir(parents=True)
        shutil.copyfile(ROOT / 'scripts/trim-font-map.py', root / 'scripts/trim-font-map.py')
        shutil.copyfile(ROOT / 'tests/xetex/test_core_inputs.py', root / 'tests/xetex/test_core_inputs.py')
        package = io.BytesIO()
        with tarfile.open(fileobj=package, mode='w:gz') as tar:
            for index in range(1416):
                name = 'a.tfm' if index == 0 else 'file-' + str(index) + '.sty'
                item = tarfile.TarInfo(name)
                item.size = 1
                tar.addfile(item, io.BytesIO(b'a'))
        data = dict(zip(core.ASSET_NAMES, [b'worker', b'format', b'converter', package.getvalue()]))
        pins = {name: {'bytes': len(value), 'sha256': hashlib.sha256(value).hexdigest()} for name, value in data.items()}
        fingerprint = hashlib.sha256((''.join(x['sha256'] for x in pins.values()) + '2025').encode()).hexdigest()
        manifest = {'engineVersion': 'swiftpdftex-v2', 'fingerprint': fingerprint, 'baseUrl': 'https://example.invalid/',
                    'assets': [{'name': name, **pin} for name, pin in pins.items()]}
        directory = root / 'src/engine-v2'
        directory.mkdir(parents=True)
        for name, value in data.items():
            (directory / name).write_bytes(value)
        raw = json.dumps(manifest).encode()
        (directory / 'engine-manifest.json').write_bytes(raw)
        (root / 'toolchain.lock.json').write_text(json.dumps({'engineV2Assets': pins,
            'engineV2Fingerprint': fingerprint, 'engineV2ManifestSha256': hashlib.sha256(raw).hexdigest(),
            'engineV2BaseUrl': manifest['baseUrl']}))
        return root

    def test_requested_map_report_allows_the_existing_pack_gate(self):
        root = self.map_fixture()
        result = subprocess.run(['python3', str(root / 'tests/xetex/test_core_inputs.py'), '--root', str(root),
                                 '--apply-generated-map', '--write-map-report'], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((root / 'build/xetex/texmf-view' / core.MAP_PATH).read_bytes(), b'a PS\n')
        report = json.loads((root / 'build/cjk/map-report.json').read_text())
        self.assertEqual(report['tfmNames'], ['a.tfm'])
        self.assertEqual(report['outputSha256'], hashlib.sha256(b'a PS\n').hexdigest())
        checked = subprocess.run(['python3', str(root / 'tests/xetex/test_core_inputs.py'), '--root', str(root),
                                  '--verify-generated-map'], capture_output=True, text=True)
        self.assertEqual(checked.returncode, 0, checked.stderr)

    def test_path_variant_materializes_map_and_report_before_pack(self):
        root = self.map_fixture()
        text = (ROOT / 'scripts/build-cjk.sh').read_text()
        match = re.search(r'^path_variant\(\) \{\n.*?^\}\n', text, re.M | re.S)
        self.assertIsNotNone(match, 'the path build entry point is missing')
        trace = root / 'trace'
        pack = root / 'scripts/pack-xetex-closure.sh'
        pack.write_text('set -e\npython3 tests/xetex/test_core_inputs.py --verify-generated-map\nprintf "pack\\n" >> "$TRACE"\n')
        script = ('set -euo pipefail\nROOT=' + shlex.quote(str(root)) + '\nTRACE=' + shlex.quote(str(trace)) +
                  '\nexport TRACE\n'
                  'build_engine() { test "${TEXKIT_REBUILD:-0}" = 1; printf "engine\\n" >> "$TRACE"; }\n'
                  'build_fonts() { printf "fonts\\n" >> "$TRACE"; }\n'
                  'build_fmt() { printf "fmt\\n" >> "$TRACE"; }\n'
                  'timed() { shift; "$@"; }\n'
                  'python3() { if [[ "$*" == *--apply-generated-map* ]]; then printf "map\\n" >> "$TRACE"; fi; command python3 "$@"; }\n'
                  'node() { case "$1" in tests/xetex/texmf-view.mjs) printf "view\\n" >> "$TRACE";; '
                  'scripts/build-xetex-worker.mjs) printf "worker\\n" >> "$TRACE";; '
                  'scripts/make-cjk-manifest.mjs) printf "manifest\\n" >> "$TRACE";; *) return 91;; esac; }\n' +
                  match.group() + '\npath_variant\n')
        result = subprocess.run(['bash', '-c', script], cwd=root, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(trace.read_text().splitlines(), ['engine', 'view', 'fonts', 'fmt', 'map', 'pack', 'worker', 'manifest'])


if __name__ == '__main__':
    unittest.main()
