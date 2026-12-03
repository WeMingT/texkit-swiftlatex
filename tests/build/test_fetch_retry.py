"""Exercise interrupted downloads without contacting upstream services."""
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]


class RetryTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)

    def run_retry(self, command, cleanup=False):
        script = self.directory / "command.sh"
        script.write_text(command)
        env = dict(os.environ, TEXKIT_RETRY_DELAYS="0 0 0 0")
        return subprocess.run(
            ["bash", "-c", 'set -euo pipefail; source "$1"; shift; retry_command "$@"',
             "retry-test", str(ROOT / "scripts/retry.sh"),
             *(["--cleanup", str(self.directory / "partial")] if cleanup else []),
             "--", "bash", str(script)], cwd=self.directory, env=env,
            text=True, capture_output=True)

    def test_retry_succeeds_after_transient_failures(self):
        result = self.run_retry('n=$(cat count 2>/dev/null || printf 0); n=$((n+1)); '
                                'printf "%s" "$n" > count; ((n >= 3))')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.directory / "count").read_text(), "3")

    def test_retry_gives_up_after_five_attempts(self):
        result = self.run_retry('n=$(cat count 2>/dev/null || printf 0); '
                                'printf "%s" "$((n+1))" > count; exit 7')
        self.assertEqual(result.returncode, 7, result.stderr)
        self.assertEqual((self.directory / "count").read_text(), "5")

    def test_retry_removes_cleanup_path_between_attempts(self):
        result = self.run_retry('[[ ! -e partial ]] || exit 9; '
                                'n=$(cat count 2>/dev/null || printf 0); n=$((n+1)); '
                                'printf "%s" "$n" > count; mkdir partial; ((n >= 3))', True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.directory / "count").read_text(), "3")
        self.assertTrue((self.directory / "partial").is_dir())


class FetchEntryTests(unittest.TestCase):
    """Run the complete shell entry with local Git and download fixtures.

    Only upstream transfers and the later TeX/port provisioning boundary
    are doubled. Checkout, SHA checks, archive extraction and shell control
    flow run unchanged from the production entry.
    """
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        (self.root / "scripts").mkdir()
        for name in ("fetch-sources.sh", "retry.sh"):
            source = ROOT / "scripts" / name
            if source.exists():
                shutil.copyfile(source, self.root / "scripts" / name)
        self.upstream = self.root / "upstream"
        self.upstream.mkdir()
        self.git = shutil.which("git")
        self.real_git("init", "-q")
        (self.upstream / "texk/web2c/xetexdir").mkdir(parents=True)
        (self.upstream / "texk/dvipdfm-x").mkdir(parents=True)
        (self.upstream / "texk/web2c/xetexdir/xetex_version.h").write_text(
            '#define XETEX_VERSION "0.999997"\n')
        (self.upstream / "texk/dvipdfm-x/configure.ac").write_text(
            'AC_INIT([dvipdfm-x (TeX Live)], [20250410]\n')
        self.real_git("add", "texk")
        self.real_git("-c", "user.name=Fixture", "-c", "user.email=1+fixture@users.noreply.github.com",
                      "commit", "-qm", "fixture")
        self.pin = self.real_git("rev-parse", "HEAD").stdout.strip()
        self.real_git("-c", "user.name=Fixture", "-c", "user.email=1+fixture@users.noreply.github.com",
                      "commit", "--allow-empty", "-qm", "next")
        self.next_pin = self.real_git("rev-parse", "HEAD").stdout.strip()
        self.real_git("branch", "poppler-24.03.0")
        lock = {field + "Commit": self.pin for field in
                ("swiftlatex", "poppler", "cairo", "freetype", "pixman", "texliveSource", "siglum")}
        lock.update(texliveSourceUrl="https://fixture.invalid/texlive", siglumUrl="https://fixture.invalid/siglum",
                    notoCjkUrl="https://fixture.invalid/fonts/", notoCjkFiles={}, unihanVersion="1",
                    unihanUrl="https://fixture.invalid/Unihan.zip", engineV1BaseUrl="https://fixture.invalid/v1/",
                    engineV2BaseUrl="https://fixture.invalid/v2/", engineV1Fingerprint="fixture")
        self.payloads = {}
        for name in ("fontconfig", "expat", "gperf"):
            output = io.BytesIO()
            with tarfile.open(fileobj=output, mode="w:gz") as archive:
                entry = tarfile.TarInfo(name + "-1/file")
                entry.size = 7
                archive.addfile(entry, io.BytesIO(b"fixture"))
            data = output.getvalue()
            self.payloads[name + "-1.tar.gz"] = data.hex()
            lock[name + "Version"] = "1"
            lock[name + "TarballSha256"] = hashlib.sha256(data).hexdigest()
            lock[name + "Url"] = "https://fixture.invalid/" + name + "-1.tar.gz"
            lock[name + "TarballBytes"] = len(data)
        for name, data in (("LICENSE", b"license"), ("Unihan.zip", b"unihan")):
            self.payloads[name] = data.hex()
        lock["notoCjkLicenseSha256"] = hashlib.sha256(b"license").hexdigest()
        lock["unihanZipSha256"] = hashlib.sha256(b"unihan").hexdigest()
        assets = [{"name": name, "bytes": 7, "sha256": hashlib.sha256(b"fixture").hexdigest()}
                  for name in ("texfiles.tar.gz", "pdftocairo.js")]
        manifest = json.dumps({"fingerprint": "fixture", "assets": assets}).encode()
        self.payloads["engine-manifest.json"] = manifest.hex()
        for asset in assets:
            self.payloads[asset["name"]] = b"fixture".hex()
        lock["engineV1Assets"] = {asset["name"]: asset for asset in assets}
        lock["engineV1Assets"]["engine-manifest.json"] = {
            "bytes": len(manifest), "sha256": hashlib.sha256(manifest).hexdigest()}
        lock["engineV2Assets"] = {asset["name"]: asset for asset in assets}
        lock["engineV2ManifestSha256"] = hashlib.sha256(manifest).hexdigest()
        (self.root / "toolchain.lock.json").write_text(json.dumps(lock))
        (self.root / "payloads.json").write_text(json.dumps(self.payloads))
        self.write_tool("git", '''import json, os, pathlib, subprocess, sys
root = pathlib.Path(os.environ["FIXTURE_ROOT"])
args = sys.argv[1:]
kind = "clone" if args[0] == "clone" else ("fetch" if "fetch" in args else "other")
target = pathlib.Path(args[-1]).name if kind == "clone" else (pathlib.Path(args[1]).name if args[0] == "-C" else "")
key = kind + ":" + target
with (root / "events").open("a") as events: events.write(json.dumps([key, args]) + "\\n")
if key == os.environ.get("FAIL_OPERATION"):
    counter = root / "attempts"
    n = int(counter.read_text()) + 1 if counter.exists() else 1
    counter.write_text(str(n))
    if kind == "clone" and pathlib.Path(args[-1]).exists(): sys.exit(9)
    if n < 3:
        if kind == "clone": pathlib.Path(args[-1]).mkdir()
        sys.exit(7)
if kind == "clone": args[-2] = (root / "upstream").as_uri()
if "checkout" in args and os.environ.get("WRONG_PIN"): args[-1] = os.environ["NEXT_PIN"]
sys.exit(subprocess.call([os.environ["REAL_GIT"], *args]))
''')
        self.write_tool("curl", '''import json, os, pathlib, sys
root = pathlib.Path(os.environ["FIXTURE_ROOT"])
args = sys.argv[1:]
with (root / "events").open("a") as events: events.write(json.dumps(["curl", args]) + "\\n")
target = pathlib.Path(args[args.index("-o") + 1])
if os.environ.get("BAD_DOWNLOAD"):
    target.write_bytes(b"corrupt"); sys.exit(0)
if "--retry" not in args or args[args.index("--retry") + 1] != "5" or "--retry-all-errors" not in args:
    target.write_bytes(b"partial"); sys.exit(18)
if args[args.index("--speed-limit") + 1] != "2048" or args[args.index("--speed-time") + 1] != "45": sys.exit(9)
data = bytes.fromhex(json.loads((root / "payloads.json").read_text())[args[-1].split("/")[-1]])
target.write_bytes(b"corrupt" if os.environ.get("BAD_DOWNLOAD") else data)
''')
        for name in ("emcc", "embuilder"):
            self.write_tool(name, 'import os, pathlib\np=pathlib.Path(os.environ["EM_CACHE"]); p.mkdir(parents=True, exist_ok=True); (p/"fixture").write_text("port")\n')
        # These consumers have independent tests; mark reaching them only.
        (self.root / "tests/xetex").mkdir(parents=True)
        for path in ("scripts/tex-sources.py", "tests/xetex/test_core_inputs.py"):
            (self.root / path).write_text('from pathlib import Path\nPath("boundary").write_text("reached")\n')

    def real_git(self, *args):
        return subprocess.run([self.git, *args], cwd=self.upstream, check=True,
                              text=True, capture_output=True)

    def write_tool(self, name, body):
        path = self.bin / name
        path.write_text("#!/usr/bin/env python3\n" + body)
        path.chmod(0o755)

    def fetch(self, **changes):
        env = dict(os.environ, PATH=str(self.bin) + os.pathsep + os.environ["PATH"],
                   FIXTURE_ROOT=str(self.root), REAL_GIT=self.git, NEXT_PIN=self.next_pin,
                   TEXKIT_RETRY_DELAYS="0 0 0 0", EM_CACHE=str(self.root / "build/em-cache"))
        env.update(changes)
        return subprocess.run(["bash", "scripts/fetch-sources.sh"], cwd=self.root,
                              env=env, capture_output=True, text=True)

    def test_real_entry_retries_normal_shallow_clone_and_fetch(self):
        for operation in ("clone:swiftlatex", "clone:poppler", "fetch:poppler"):
            with self.subTest(operation=operation):
                for name in ("src", "build"):
                    shutil.rmtree(self.root / name, ignore_errors=True)
                (self.root / "attempts").unlink(missing_ok=True)
                result = self.fetch(FAIL_OPERATION=operation)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual((self.root / "attempts").read_text(), "3")
                for name in ("swiftlatex", "poppler"):
                    head = subprocess.check_output([self.git, "-C", str(self.root / "src" / name), "rev-parse", "HEAD"], text=True).strip()
                    self.assertEqual(head, self.pin)
                self.assertEqual((self.root / "src/engine-v1/pdftocairo.js").read_bytes(), b"fixture")

    def test_wrong_checkout_pin_stops_without_retry_or_later_downloads(self):
        result = self.fetch(WRONG_PIN="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("expected " + self.pin, result.stderr)
        self.assertFalse((self.root / "boundary").exists())
        events = [json.loads(line) for line in (self.root / "events").read_text().splitlines()]
        self.assertEqual(sum(event[0] == "clone:swiftlatex" for event in events), 1)
        self.assertFalse(any(event[0] == "curl" for event in events))

    def test_bad_download_stops_without_retrying_content_validation(self):
        result = self.fetch(BAD_DOWNLOAD="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("FAILED", result.stdout)
        self.assertFalse((self.root / "boundary").exists())
        self.assertFalse((self.root / "src/fontconfig").exists())
        events = [json.loads(line) for line in (self.root / "events").read_text().splitlines()]
        self.assertEqual(sum(event[0] == "curl" for event in events), 1)


if __name__ == "__main__":
    unittest.main()
