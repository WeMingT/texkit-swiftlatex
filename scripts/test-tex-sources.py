"""Exercise source identity failures and documented-source declarations."""
import contextlib
import hashlib
import http.client
import importlib.util
import io
from pathlib import Path
import socket
import ssl
import tarfile
import tempfile
import unittest
from unittest import mock
import urllib.error


spec = importlib.util.spec_from_file_location("tex_sources", Path(__file__).with_name("tex-sources.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
scan_spec = importlib.util.spec_from_file_location("scan_artifacts", Path(__file__).with_name("scan-artifacts.py"))
scanner = importlib.util.module_from_spec(scan_spec)
scan_spec.loader.exec_module(scanner)


class SourceIdentityTests(unittest.TestCase):
    def test_exact_source_identity(self):
        module.verify_blob(b"source", {"bytes": 6, "sha256": "41cf6794ba4200b839c53531555f0f3998df4cbb01a4d5cb0b94e3ca5e23947d"})

    def test_truncated_source_is_rejected(self):
        with self.assertRaises(ValueError):
            module.verify_blob(b"sourc", {"bytes": 6, "sha256": "41cf6794ba4200b839c53531555f0f3998df4cbb01a4d5cb0b94e3ca5e23947d"})

    def test_changed_source_is_rejected(self):
        with self.assertRaises(ValueError):
            module.verify_blob(b"Source", {"bytes": 6, "sha256": "41cf6794ba4200b839c53531555f0f3998df4cbb01a4d5cb0b94e3ca5e23947d"})

    def test_declared_sources_stop_at_end_of_header(self):
        text = b"%% generated with the docstrip utility.\n%% The original source files were:\n%% one.dtx (with options: `a')\n%% two.fdd (with options: `b')\n%%\n% unrelated.ins\n"
        self.assertEqual(module.declared_sources(text), ["one.dtx", "two.fdd"])

    def test_source_without_generated_header(self):
        self.assertEqual(module.declared_sources(b"% Original source\n\\relax\n"), [])

    def test_identity_inside_an_official_archive_is_rejected(self):
        inner = io.BytesIO()
        with tarfile.open(fileobj=inner, mode="w:xz") as archive:
            member = tarfile.TarInfo("source/example.tex")
            data = b"% unexpected-build-machine\n"
            member.size, member.mtime = len(data), 123
            archive.addfile(member, io.BytesIO(data))
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "tex-sources.tar.gz"
            with tarfile.open(target, "w:gz") as archive:
                member = tarfile.TarInfo("archives/example.source.tar.xz")
                member.size, member.mode = len(inner.getvalue()), 0o644
                archive.addfile(member, io.BytesIO(inner.getvalue()))
            self.assertTrue(scanner.scan(target, [("unexpected-build-machine", False)]))

    def test_original_archive_dates_are_preserved(self):
        inner = io.BytesIO()
        with tarfile.open(fileobj=inner, mode="w:xz") as archive:
            member = tarfile.TarInfo("source/example.tex")
            data = b"% original source\n"
            member.size, member.mtime = len(data), 123
            archive.addfile(member, io.BytesIO(data))
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "tex-sources.tar.gz"
            with tarfile.open(target, "w:gz") as archive:
                member = tarfile.TarInfo("archives/example.source.tar.xz")
                member.size, member.mode = len(inner.getvalue()), 0o644
                archive.addfile(member, io.BytesIO(inner.getvalue()))
            self.assertEqual(scanner.scan(target, [("unexpected-build-machine", False)]), [])


class SourceDownloadTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.data = b"source"
        self.record = {"path": "archives/example.tar.xz", "bytes": len(self.data),
                       "sha512": hashlib.sha512(self.data).hexdigest()}
        self.target = self.root / "src/tex-sources/example.tar.xz"
        for patch in (mock.patch.object(module, "ROOT", self.root),
                      mock.patch.object(module, "configuration", return_value=({}, None, {})),
                      mock.patch.object(module, "archive_records", return_value=[self.record])):
            patch.start()
            self.addCleanup(patch.stop)

    def fetch_with(self, outcomes, repair=False):
        self.opener = mock.Mock(side_effect=outcomes)
        self.output = io.StringIO()
        with mock.patch.object(module.urllib.request, "urlopen", self.opener), \
                mock.patch("time.sleep") as self.sleep, contextlib.redirect_stdout(self.output):
            if repair:
                module.fetch(repair_downloads=True)
            else:
                module.fetch()

    def http_error(self, code):
        return urllib.error.HTTPError(module.ARCHIVE_URL + "example.tar.xz", code,
                                      "test response", {}, None)

    def test_two_temporary_failures_then_success(self):
        self.fetch_with([http.client.RemoteDisconnected("test disconnect"),
                         urllib.error.URLError("test interruption"), io.BytesIO(self.data)])
        self.assertEqual(self.target.read_bytes(), self.data)
        module.verify_blob(self.target.read_bytes(), self.record)
        self.assertEqual(self.opener.call_count, 3)
        self.assertEqual(self.sleep.call_args_list, [mock.call(5), mock.call(15)])
        retry_lines = [line for line in self.output.getvalue().splitlines() if "Retrying" in line]
        self.assertEqual(len(retry_lines), 2)
        for attempt, error, line in zip((1, 2), ("RemoteDisconnected", "URLError"), retry_lines):
            self.assertIn("example.tar.xz", line)
            self.assertIn(f"attempt {attempt}/5", line)
            self.assertIn(error, line)
        for call in self.opener.call_args_list:
            self.assertEqual(call.args[0].full_url, module.ARCHIVE_URL + "example.tar.xz")
            self.assertEqual(call.args[0].get_header("User-agent"), "TeX-source-distribution/1")
            self.assertEqual(call.kwargs, {"timeout": 60})

    def test_retries_ssl_error_during_read(self):
        response = mock.MagicMock()
        response.__enter__.return_value = response
        response.read.side_effect = ssl.SSLError("interrupted response")
        self.fetch_with([response, io.BytesIO(self.data)])
        self.assertEqual(self.target.read_bytes(), self.data)
        module.verify_blob(self.target.read_bytes(), self.record)
        self.sleep.assert_called_once_with(5)

    def test_temporary_failure_stops_after_five_attempts(self):
        error = http.client.RemoteDisconnected("persistent test disconnect")
        with self.assertRaises(http.client.RemoteDisconnected) as caught:
            self.fetch_with([error] * 5)
        self.assertIs(caught.exception, error)
        self.assertEqual(self.opener.call_count, 5)
        self.assertEqual(self.sleep.call_args_list,
                         [mock.call(5), mock.call(15), mock.call(30), mock.call(60)])
        self.assertEqual(self.output.getvalue().count("Retrying"), 4)
        self.assertFalse(self.target.exists())

    def test_other_http_statuses_fail_without_retry(self):
        for code in (400, 401, 403, 404, 408):
            with self.subTest(code=code):
                error = self.http_error(code)
                with self.assertRaises(urllib.error.HTTPError) as caught:
                    self.fetch_with([error])
                self.assertIs(caught.exception, error)
                self.assertEqual(self.opener.call_count, 1)
                self.sleep.assert_not_called()
                self.assertFalse(self.target.exists())

    def test_sha512_mismatch_fails_without_retry_or_file(self):
        with self.assertRaisesRegex(ValueError, "checksum differs"):
            self.fetch_with([io.BytesIO(b"Source")])
        self.assertEqual(self.opener.call_count, 1)
        self.sleep.assert_not_called()
        self.assertFalse(self.target.exists())

    def test_size_mismatch_fails_without_retry_or_file(self):
        with self.assertRaisesRegex(ValueError, "byte count differs"):
            self.fetch_with([io.BytesIO(b"sourc")])
        self.assertEqual(self.opener.call_count, 1)
        self.sleep.assert_not_called()
        self.assertFalse(self.target.exists())

    def test_temporary_error_types_are_retried(self):
        errors = [urllib.error.URLError("test interruption"),
                  http.client.HTTPException("test HTTP interruption"),
                  http.client.RemoteDisconnected("test disconnect"),
                  http.client.IncompleteRead(b"sou", 3),
                  ConnectionError("test connection error"),
                  TimeoutError("test timeout"), socket.timeout("test socket timeout")]
        for error in errors:
            with self.subTest(error=type(error).__name__):
                self.fetch_with([error, io.BytesIO(self.data)])
                self.assertEqual(self.target.read_bytes(), self.data)
                self.assertEqual(self.opener.call_count, 2)
                self.sleep.assert_called_once_with(5)
                self.assertIn(type(error).__name__, self.output.getvalue())
                self.target.unlink()

    def test_http_429_and_server_errors_are_retried(self):
        for code in (429, 500, 503, 599):
            with self.subTest(code=code):
                self.fetch_with([self.http_error(code), io.BytesIO(self.data)])
                self.assertEqual(self.target.read_bytes(), self.data)
                self.assertEqual(self.opener.call_count, 2)
                self.sleep.assert_called_once_with(5)
                self.target.unlink()

    def test_interrupted_response_body_is_discarded(self):
        response = mock.MagicMock()
        response.__enter__.return_value = response
        response.read.side_effect = http.client.IncompleteRead(b"sou", 3)
        self.fetch_with([response, io.BytesIO(self.data)])
        self.assertEqual(self.target.read_bytes(), self.data)
        self.assertEqual(self.opener.call_count, 2)
        self.sleep.assert_called_once_with(5)
        response.__exit__.assert_called_once()

    def test_existing_archive_is_verified_without_download(self):
        self.target.parent.mkdir(parents=True)
        self.target.write_bytes(self.data)
        self.fetch_with([])
        self.opener.assert_not_called()
        self.sleep.assert_not_called()
        self.assertIn("Verified existing archive: example.tar.xz", self.output.getvalue())
        self.assertEqual(self.target.read_bytes(), self.data)

    def test_existing_corrupt_archive_is_rejected_without_download(self):
        self.target.parent.mkdir(parents=True)
        self.target.write_bytes(b"Source")
        with self.assertRaisesRegex(ValueError, "checksum differs"):
            self.fetch_with([])
        self.opener.assert_not_called()
        self.sleep.assert_not_called()
        self.assertEqual(self.target.read_bytes(), b"Source")

    def test_corrupt_restored_archive_is_repaired_with_all_checks(self):
        self.target.parent.mkdir(parents=True)
        self.target.write_bytes(b'Source')
        self.record['sha256'] = hashlib.sha256(self.data).hexdigest()
        self.fetch_with([io.BytesIO(self.data)], repair=True)
        self.assertEqual(self.target.read_bytes(), self.data)
        module.verify_blob(self.target.read_bytes(), self.record)
        self.assertEqual(self.opener.call_count, 1)

    def test_verified_restored_archive_needs_no_download_in_repair_mode(self):
        self.target.parent.mkdir(parents=True)
        self.target.write_bytes(self.data)
        self.fetch_with([], repair=True)
        self.opener.assert_not_called()
        self.assertEqual(self.target.read_bytes(), self.data)

    def test_bad_repair_keeps_the_previous_bytes(self):
        self.target.parent.mkdir(parents=True)
        self.target.write_bytes(b'Source')
        with self.assertRaisesRegex(ValueError, 'checksum differs'):
            self.fetch_with([io.BytesIO(b'broken')], repair=True)
        self.assertEqual(self.target.read_bytes(), b'Source')

    def test_short_repair_keeps_the_previous_bytes(self):
        self.target.parent.mkdir(parents=True)
        self.target.write_bytes(b'Source')
        with self.assertRaisesRegex(ValueError, 'byte count differs'):
            self.fetch_with([io.BytesIO(b'short')], repair=True)
        self.assertEqual(self.target.read_bytes(), b'Source')

    def test_repair_rejects_links_non_files_and_linked_parents(self):
        self.target.parent.mkdir(parents=True)
        outside = self.root / 'outside'
        outside.write_bytes(self.data)
        for kind in ['link', 'broken-link', 'directory']:
            with self.subTest(kind=kind):
                if kind == 'directory': self.target.mkdir()
                else: self.target.symlink_to(outside if kind == 'link' else self.root / 'absent')
                try:
                    with self.assertRaisesRegex(ValueError, 'regular|symbolic'):
                        self.fetch_with([], repair=True)
                    self.opener.assert_not_called()
                finally:
                    if kind == 'directory': self.target.rmdir()
                    else: self.target.unlink()
        directory = self.target.parent
        directory.rename(self.root / 'linked-directory')
        directory.symlink_to(self.root / 'linked-directory')
        with self.assertRaisesRegex(ValueError, 'symbolic'):
            self.fetch_with([], repair=True)


if __name__ == "__main__":
    unittest.main()
