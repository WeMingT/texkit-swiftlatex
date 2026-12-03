"""Exercise artifact scanning through its public command line."""
from pathlib import Path
import base64
import gzip
import io
import os
import socket
import subprocess
import sys
import tarfile
import tempfile
import unittest


SCANNER = Path(__file__).resolve().parents[2] / "scripts/scan-artifacts.py"


class ArtifactScanTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)

    def scan(self, path, *options):
        return subprocess.run([sys.executable, str(SCANNER), *options, str(path)],
                              capture_output=True, text=True)

    def scan_container_home(self, path, *options, host_needles=""):
        # Model the container home without changing the process environment.
        code = """from pathlib import Path
from unittest.mock import patch
import runpy
import sys
sys.argv = sys.argv[1:]
with patch('pathlib.Path.home', return_value=Path('/root')):
    runpy.run_path(sys.argv[0], run_name='__main__')
"""
        environment = dict(os.environ, TEXKIT_HOST_NEEDLES=host_needles)
        return subprocess.run(
            [sys.executable, "-c", code, str(SCANNER), *options, str(path)],
            capture_output=True, text=True, env=environment)

    def payloads(self, content):
        plain = self.root / "payload.bin"
        plain.write_bytes(content)
        compressed = self.root / "payload.bin.gz"
        compressed.write_bytes(gzip.compress(content, mtime=0))
        return (plain, compressed, self.archive(content))

    def assert_container_scan(self, content, expected, *options, host_needles=""):
        for path in self.payloads(content):
            with self.subTest(format=path.name, content=content):
                result = self.scan_container_home(path, *options, host_needles=host_needles)
                self.assertEqual(result.returncode, expected, result.stdout + result.stderr)

    def archive(self, content, *, uid=0):
        path = self.root / "payload.tar.gz"
        with tarfile.open(path, "w:gz") as archive:
            member = tarfile.TarInfo("texmf-dist/neutral.txt")
            member.size = len(content)
            member.uid = uid
            member.mode = 0o644
            archive.addfile(member, io.BytesIO(content))
        return path

    def test_scan_clean(self):
        plain = self.root / "neutral.txt"
        plain.write_bytes(b"neutral artifact\n")
        compressed = self.root / "neutral.txt.gz"
        compressed.write_bytes(gzip.compress(plain.read_bytes(), mtime=0))
        for path in (plain, compressed, self.archive(plain.read_bytes())):
            with self.subTest(path=path.name):
                result = self.scan(path)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_scan_home_in_gzip(self):
        home = str(self.root / "example-home")
        path = self.root / "leak.gz"
        path.write_bytes(gzip.compress(home.encode(), mtime=0))
        result = self.scan(path, "--needle", home)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("gzip", result.stdout)
        self.assertIn(home, result.stdout)

    def test_scan_tar_owner(self):
        result = self.scan(self.archive(b"neutral", uid=1001))
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("uid", result.stdout)
        self.assertIn("1001", result.stdout)

    def test_scan_tar_member(self):
        hostname = socket.gethostname()
        result = self.scan(self.archive(hostname.encode()))
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("texmf-dist/neutral.txt", result.stdout)
        self.assertIn(hostname, result.stdout)

    def test_exact_icu_home_resource(self):
        self.assert_container_scan(b"\0icudt76l/brkitr/root.res\0", 0)

    def test_absolute_home_path(self):
        self.assert_container_scan(b"\0/root/leaked-build/file.c\0", 1)

    def test_mixed_resource_and_home_path(self):
        neutral = b"\0icudt76l/brkitr/root.res\0"
        leak = b"\0/root/leaked-build/file.c\0"
        for content in (neutral + leak, leak + neutral):
            self.assert_container_scan(content, 1)

    def test_resource_field_boundaries(self):
        for content in (
            b"\0prefixicudt76l/brkitr/root.res\0",
            b"\0icudt76l/brkitr/root.res-suffix\0",
            b"icudt76l/brkitr/root.res\0",
            b"\0icudt76l/brkitr/root.res",
            b"\0icudt76l/other/root.res\0",
        ):
            self.assert_container_scan(content, 1)

    def test_explicit_home_needle_stays_strict(self):
        self.assert_container_scan(b"\0icudt76l/brkitr/root.res\0", 1,
                                   "--needle", "/root")

    def test_host_home_needle_stays_strict(self):
        self.assert_container_scan(b"\0icudt76l/brkitr/root.res\0", 1,
                                   host_needles="/root")

    def pair(self, source=None, wasm=b"\0asm\x01\0\0\0", name="xetex.wasm"):
        js = self.root / "worker.js"
        js.write_text(source if source is not None else
                      'function findWasmBinary(){return locateFile("xetex.wasm")}', encoding="utf-8")
        binary = self.root / name
        binary.write_bytes(wasm)
        return js, binary

    def paired_scan(self, js, binary, *extra):
        return subprocess.run([sys.executable, str(SCANNER), *extra,
                               "--external-wasm", str(js), str(binary), str(js), str(binary)],
                              capture_output=True, text=True)

    def test_valid_external_pair(self):
        js, binary = self.pair()
        result = self.paired_scan(js, binary)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_missing_external_pair_fails(self):
        js, _ = self.pair()
        result = self.scan(js)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)

    def test_wrong_external_filename_fails(self):
        js, binary = self.pair(name="wrong.wasm")
        result = self.paired_scan(js, binary)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)

    def test_incomplete_external_header_fails(self):
        for wasm in (b"\0asm", b"\0asm\x02\0\0\0", b"not-wasm"):
            with self.subTest(wasm=wasm):
                js, binary = self.pair(wasm=wasm)
                result = self.paired_scan(js, binary)
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)

    def test_identity_in_external_wasm_and_raw_js_fails(self):
        needle = "paired-fixture-identity"
        js, binary = self.pair(wasm=b"\0asm\x01\0\0\0" + needle.encode())
        result = self.paired_scan(js, binary, "--needle", needle)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("paired external wasm", result.stdout)
        js, binary = self.pair()
        js.write_text(js.read_text() + "/*" + needle + "*/")
        result = self.paired_scan(js, binary, "--needle", needle)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("raw", result.stdout)

    def test_extra_inline_identity_is_scanned(self):
        needle = "inline-fixture-identity"
        encoded = base64.b64encode(b"\0asm\x01\0\0\0" + needle.encode()).decode()
        js, binary = self.pair()
        js.write_text(js.read_text() + ';const extra="data:application/wasm;base64,' + encoded + '";')
        result = self.paired_scan(js, binary, "--needle", needle)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("decoded wasm", result.stdout)

    def test_extra_bad_inline_fails_with_external_pair(self):
        for extra in ("binaryDecode('bad-header')", "binaryDecode(variable)",
                      'const wasmBinaryFile="unknown.wasm";',
                      'const wasmBinaryFile="data:application/wasm;base64,";',
                      'const extra="data:application/wasm;base64,%%%";'):
            with self.subTest(extra=extra):
                js, binary = self.pair()
                js.write_text(js.read_text() + ";" + extra)
                result = self.paired_scan(js, binary)
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)

    def test_duplicate_or_unscanned_pair_fails(self):
        js, binary = self.pair()
        pair = ["--external-wasm", str(js), str(binary)]
        for args in (pair + pair + [str(js)], pair + [str(binary)],
                     pair + [str(js), str(js)],
                     ["--external-wasm", str(binary), str(binary), str(binary)]):
            with self.subTest(args=args):
                result = subprocess.run([sys.executable, str(SCANNER), *args], capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_wrong_or_duplicate_loader_fails(self):
        loader = 'function findWasmBinary(){return locateFile("xetex.wasm")}'
        for source in (loader.replace("xetex.wasm", "other.wasm"), loader + loader,
                       loader + 'function findWasmBinary(){return other()}'):
            with self.subTest(source=source):
                js, binary = self.pair(source=source)
                result = self.paired_scan(js, binary)
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)

    def test_tar_header_fields_fail(self):
        for field, value in (("gid", 1), ("uname", "fixture"), ("gname", "fixture"),
                             ("mtime", 1), ("mode", 0o600)):
            with self.subTest(field=field):
                path = self.root / "header.tar.gz"
                with tarfile.open(path, "w:gz") as archive:
                    member = tarfile.TarInfo("neutral.txt")
                    member.size, member.mode = 1, 0o644
                    setattr(member, field, value)
                    archive.addfile(member, io.BytesIO(b"x"))
                result = self.scan(path)
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
