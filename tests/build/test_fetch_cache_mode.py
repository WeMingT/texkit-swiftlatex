"""Exercise restored download verification through the real fetch entry."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('fetch_fixture', Path(__file__).with_name('test_fetch_retry.py'))
fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixtures)


class DownloadCacheTests(fixtures.FetchEntryTests):
    def setUp(self):
        super().setUp()
        lock = json.loads((self.root / 'toolchain.lock.json').read_text())
        font = 'NotoSansCJKsc-Regular.otf'
        self.payloads[font] = b'font'.hex()
        lock['notoCjkFiles'] = {'Sans/OTF/SimplifiedChinese/' + font: hashlib.sha256(b'font').hexdigest()}
        for name in ['swiftlatexpdftex.worker.js', 'swiftlatexpdftex.fmt']:
            self.payloads[name] = b'fixture'.hex()
            lock['engineV2Assets'][name] = {'name': name, 'bytes': 7, 'sha256': hashlib.sha256(b'fixture').hexdigest()}
        manifest = json.dumps({'fingerprint': 'fixture', 'assets': list(lock['engineV2Assets'].values())}).encode()
        self.payloads['engine-manifest.json'] = manifest.hex()
        lock['engineV1Assets']['engine-manifest.json'] = {'bytes': len(manifest), 'sha256': hashlib.sha256(manifest).hexdigest()}
        lock['engineV2ManifestSha256'] = hashlib.sha256(manifest).hexdigest()
        (self.root / 'toolchain.lock.json').write_text(json.dumps(lock))
        self.texlive = self.root / 'texlive'
        (self.texlive / 'tlpkg').mkdir(parents=True)
        data = b'source'
        db = ('name latex\nrevision 1\ncontainersize 6\ncontainerchecksum ' + hashlib.sha512(data).hexdigest() + '\n\n').encode()
        (self.texlive / 'tlpkg/texlive.tlpdb').write_bytes(db)
        (self.root / 'closure').mkdir()
        policy = {'tlpdbSha256': hashlib.sha256(db).hexdigest(),
                  'packages': [{'name': 'latex', 'runtime': True, 'source': False, 'documentation': False}]}
        (self.root / 'closure/tex-source-policy.json').write_text(json.dumps(policy))
        self.payloads['latex.tar.xz'] = data.hex()
        (self.root / 'payloads.json').write_text(json.dumps(self.payloads))
        shutil.copyfile(ROOT / 'scripts/tex-sources.py', self.root / 'scripts/tex-sources-real.py')
        (self.root / 'scripts/tex-sources.py').write_text('''import importlib.util, io, json, os
from pathlib import Path
p = Path(__file__).with_name('tex-sources-real.py')
spec = importlib.util.spec_from_file_location('real_sources', p)
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
def transfer(request, timeout):
    assert timeout == 60
    name = request.full_url.rsplit('/', 1)[1]
    with (m.ROOT / 'events').open('a') as f: f.write(json.dumps(['tex-download', name]) + '\\n')
    data = bytes.fromhex(json.loads((m.ROOT / 'payloads.json').read_text())[name])
    return io.BytesIO(b'corrupt' if os.environ.get('BAD_TEX_DOWNLOAD') else data)
m.urllib.request.urlopen = transfer
m.main()
''')

    def environment(self, **changes):
        env = dict(os.environ, PATH=str(self.bin) + os.pathsep + os.environ['PATH'],
                   FIXTURE_ROOT=str(self.root), REAL_GIT=self.git, NEXT_PIN=self.next_pin,
                   TEXKIT_RETRY_DELAYS='0 0 0 0', EM_CACHE=str(self.root / 'build/em-cache'),
                   TEXLIVE_ROOT=str(self.texlive))
        env.update(changes)
        return env

    def fetch(self, repair=False, **changes):
        return subprocess.run(['bash', 'scripts/fetch-sources.sh', *(['--repair-downloads'] if repair else [])],
                              cwd=self.root, env=self.environment(**changes), capture_output=True, text=True)

    def prepare_downloads(self):
        result = self.fetch()
        self.assertEqual(result.returncode, 0, result.stderr)
        # Each restored-download scenario starts without an extracted font tree.
        shutil.rmtree(self.root / 'src/fontconfig')
        (self.root / 'events').write_text('')

    def transfers(self):
        return [json.loads(line) for line in (self.root / 'events').read_text().splitlines()
                if json.loads(line)[0] in ['curl', 'tex-download']]

    def test_source_does_not_fetch_or_replace_a_caller_trap(self):
        script = 'trap "true" EXIT; before=$(trap -p EXIT); source scripts/fetch-sources.sh; [[ $(trap -p EXIT) == "$before" ]]'
        result = subprocess.run(['bash', '-c', script], cwd=self.root, env=self.environment(), capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.root / 'src').exists())
        self.assertFalse((self.root / 'build').exists())

    def test_verified_restored_files_do_not_use_network(self):
        self.prepare_downloads()
        result = self.fetch(repair=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.transfers(), [])
        self.assertEqual((self.root / 'src/.downloads/fontconfig-1.tar.gz').read_bytes(), bytes.fromhex(self.payloads['fontconfig-1.tar.gz']))
        self.assertEqual((self.root / 'src/fontconfig/file').read_bytes(), b'fixture')

    def test_bad_shell_download_is_repaired_only_when_requested(self):
        for repair in [False, True]:
            with self.subTest(repair=repair):
                if (self.root / 'src').exists(): shutil.rmtree(self.root / 'src')
                self.prepare_downloads()
                target = self.root / 'src/noto-cjk/LICENSE'
                target.write_bytes(b'corrupt')
                result = self.fetch(repair=repair)
                self.assertEqual(result.returncode == 0, repair, result.stderr)
                self.assertEqual(target.read_bytes(), b'license' if repair else b'corrupt')
                self.assertEqual(len(self.transfers()), 1 if repair else 0)

    def test_bad_replacement_preserves_the_previous_download(self):
        self.prepare_downloads()
        target = self.root / 'src/noto-cjk/LICENSE'
        target.write_bytes(b'corrupt')
        result = self.fetch(repair=True, BAD_DOWNLOAD='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(target.read_bytes(), b'corrupt')
        self.assertEqual(len(self.transfers()), 1)

    def test_size_mismatch_preserves_the_previous_download(self):
        self.prepare_downloads()
        target = self.root / 'src/.downloads/gperf-1.tar.gz'
        target.write_bytes(b'corrupt')
        lock = json.loads((self.root / 'toolchain.lock.json').read_text())
        lock['gperfTarballBytes'] += 1
        (self.root / 'toolchain.lock.json').write_text(json.dumps(lock))
        result = self.fetch(repair=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(target.read_bytes(), b'corrupt')

    def test_fontconfig_cannot_use_an_unverified_extracted_tree(self):
        self.prepare_downloads()
        directory = self.root / 'src/fontconfig'
        directory.mkdir()
        (directory / 'file').write_bytes(b'unverified')
        result = self.fetch(repair=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((directory / 'file').read_bytes(), b'unverified')

    def test_links_and_non_files_are_refused_without_transfer(self):
        for kind in ['link', 'broken-link', 'directory', 'parent-link']:
            with self.subTest(kind=kind):
                if (self.root / 'src').exists(): shutil.rmtree(self.root / 'src')
                self.prepare_downloads()
                target = self.root / 'src/noto-cjk/LICENSE'
                if kind == 'parent-link':
                    (self.root / 'src/noto-cjk').rename(self.root / 'outside-fonts')
                    (self.root / 'src/noto-cjk').symlink_to(self.root / 'outside-fonts')
                else:
                    target.unlink()
                    if kind == 'directory': target.mkdir()
                    else:
                        outside = self.root / ('outside-' + kind)
                        if kind == 'link': outside.write_bytes(b'license')
                        target.symlink_to(outside)
                result = self.fetch(repair=True)
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertEqual(self.transfers(), [])

    def test_download_destination_must_belong_to_the_fixed_inventory(self):
        destination = self.root / 'outside/LICENSE'
        script = 'source scripts/fetch-sources.sh; fetch_verified_file LICENSE https://fixture.invalid/LICENSE "$1" "$2"'
        result = subprocess.run(['bash', '-c', script, 'fixture', hashlib.sha256(b'license').hexdigest(), str(destination)],
                                cwd=self.root, env=self.environment(), capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(destination.exists())

    def test_unknown_matching_cache_file_or_directory_is_refused(self):
        for kind in ['file', 'directory']:
            with self.subTest(kind=kind):
                if (self.root / 'src').exists(): shutil.rmtree(self.root / 'src')
                self.prepare_downloads()
                path = self.root / 'src/.downloads/fontconfig-other.tar.gz'
                if kind == 'file': path.write_bytes(b'unknown')
                else: path.mkdir()
                result = self.fetch(repair=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertTrue(path.exists())


if __name__ == '__main__':
    unittest.main()
