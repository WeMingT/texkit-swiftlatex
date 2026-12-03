"""Verify mount ownership after success, failure and termination."""
import json
import hashlib
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import tempfile
import time
import unittest


ROOT = Path(__file__).resolve().parents[2]
WRITE = ('mkdir -p build/owner-test/b/c; printf data > build/owner-test/b/c/file; '
         'chown -R 1234:2345 build/owner-test')


class SourcePatchOwnershipTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="source-patch-ownership-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)

    @staticmethod
    def function(script, name):
        text = (ROOT / "scripts" / script).read_text()
        match = re.search(r"^" + re.escape(name) + r"\(\) \{\n.*?^\}\n", text, re.M | re.S)
        if match is None:
            raise AssertionError("source stage function is missing: " + name)
        return match.group()

    def check_stage(self, stage, source_name, patch_name, has_git=True):
        source = self.root / "src" / source_name
        source.mkdir(parents=True)
        original = b"original input\n"
        patched = b"patched input\n"
        (source / "input").write_bytes(original)
        if has_git:
            subprocess.run(["git", "init", "-q", str(source)], check=True)
            subprocess.run(["git", "-C", str(source), "add", "input"], check=True)
        patch = self.root / "patches" / patch_name
        patch.parent.mkdir(parents=True, exist_ok=True)
        patch.write_text("diff --git a/input b/input\n--- a/input\n+++ b/input\n"
                         "@@ -1 +1 @@\n-original input\n+patched input\n")
        script = ("set -euo pipefail\nROOT=" + shlex.quote(str(self.root)) +
                  "\nSRC=" + shlex.quote(str(source if source_name == "swiftlatex" else source.parent)) +
                  "\nPATCH=" + shlex.quote(str(patch)) + "\n" + stage + "\n")
        call = "stage_patch" if source_name == "swiftlatex" else (
            "stage_tex" if patch_name.endswith("0001-texkit-font-fallback.patch") else "stage_port_patches")
        results = []
        for different_owner in (False, True):
            (source / "input").write_bytes(original)
            env = dict(os.environ, GIT_TRACE_SETUP="1")
            if different_owner:
                env["GIT_TEST_ASSUME_DIFFERENT_OWNER"] = "1"
            result = subprocess.run(["bash", "-c", script + call], env=env,
                                    capture_output=True, text=True, timeout=10)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertEqual((source / "input").read_bytes(), patched)
            results.append(result)
        for result in results:
            if has_git:
                self.assertIn("setup: git_dir: .git", result.stderr)
                self.assertIn("setup: worktree: " + str(source), result.stderr)
            else:
                self.assertNotIn("setup: git_dir:", result.stderr)
                self.assertNotIn("setup: worktree:", result.stderr)

    def test_worker_patch_keeps_source_repository_mode_after_return(self):
        self.check_stage(self.function("build-worker.sh", "stage_patch"), "swiftlatex", "worker.patch")

    def test_port_patch_keeps_source_repository_mode_after_return(self):
        self.check_stage(self.function("build-xetex.sh", "stage_port_patches"), "texlive-source",
                         "xetex/port-01-fixture.patch")

    def test_fontconfig_patch_keeps_non_repository_mode(self):
        self.check_stage(self.function("build-xetex.sh", "stage_port_patches"), "fontconfig",
                         "xetex/port-02-fontconfig-fixture.patch", has_git=False)

    def test_fallback_patch_keeps_source_repository_mode_after_return(self):
        stage = self.function("build-xetex.sh", "stage_tex")
        # Execute the production patch preamble without compiling a toolchain.
        preamble, compiler = stage.split("  cc=$(wasm_compiler emcc)", 1)
        self.assertTrue(compiler)
        self.check_stage(self.function("build-xetex.sh", "stage_port_patches") + preamble + "}\n",
                         "texlive-source", "xetex/0001-texkit-font-fallback.patch")


class OwnershipTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(tempfile.mkdtemp(prefix="texkit-ownership-"))
        self.addCleanup(self.remove_fixture)
        self.tree = self.directory / "tree"
        (self.tree / "scripts").mkdir(parents=True)
        shutil.copyfile(ROOT / "scripts/in-builder.sh", self.tree / "scripts/in-builder.sh")
        shutil.copyfile(ROOT / "toolchain.lock.json", self.tree / "toolchain.lock.json")
        shutil.copytree(ROOT / "docker", self.tree / "docker")
        subprocess.run(["git", "init", "-q", str(self.tree)], check=True)
        self.docker = shutil.which("docker")
        payload = (ROOT / "docker/builder.Dockerfile").read_bytes() + (ROOT / "docker/requirements.txt").read_bytes()
        self.builder_tag = "texkit-cjk-builder:" + hashlib.sha256(payload).hexdigest()[:12]
        self.cid = self.directory / "cid"
        self.bin = self.directory / "bin"
        self.bin.mkdir()
        shim = self.bin / "docker"
        shim.write_text('#!/usr/bin/env bash\nset -euo pipefail\n'
                        'case "${1:-}" in build|pull|prune|rmi) exit 88;; esac\n'
                        'if [[ "${1:-}" == run ]]; then shift; exec ' + shlex.quote(self.docker) +
                        ' run --pull=never --label texkit-ownership-test=1 --cidfile ' + shlex.quote(str(self.cid)) +
                        ' "$@"; fi\nexec ' + shlex.quote(self.docker) + ' "$@"\n')
        shim.chmod(0o755)
        self.env = dict(os.environ, PATH=str(self.bin) + os.pathsep + os.environ["PATH"])

    def args(self, command, image="builder"):
        return ["bash", "scripts/in-builder.sh", "--network", "none", "--image", image,
                "--", "bash", "-c", command]

    def owned_container(self):
        if not self.cid.exists():
            return None
        cid = self.cid.read_text().strip()
        result = subprocess.run([self.docker, "inspect", cid], text=True, capture_output=True)
        if result.returncode:
            return None
        container = json.loads(result.stdout)[0]
        self.assertEqual(container["Config"]["Labels"].get("texkit-ownership-test"), "1")
        self.assertTrue(any(m["Source"] == str(self.tree) for m in container["Mounts"]))
        return cid

    def remove_fixture(self):
        cid = self.owned_container()
        if cid:
            subprocess.run([self.docker, "kill", "--signal", "KILL", cid], check=True,
                           stdout=subprocess.DEVNULL)
        # Red runs leave foreign-owned fixture directories; recover only
        # this dedicated mount using the already installed rootless image.
        if self.tree.exists():
            result = subprocess.run([self.docker, "run", "--rm", "--pull=never", "--network", "none",
                                     "-v", str(self.tree) + ":/fixture", self.builder_tag,
                                     "bash", "-c", 'owner=$(stat -c "%u:%g" /fixture); find /fixture -xdev -exec chown -h "$owner" {} +'],
                                    text=True, capture_output=True)
            if result.returncode:
                raise RuntimeError(result.stderr)
        shutil.rmtree(self.directory)

    def assert_owned(self):
        owner = self.tree.stat()
        for path in self.tree.rglob("*"):
            value = path.lstat()
            self.assertEqual((value.st_uid, value.st_gid), (owner.st_uid, owner.st_gid), str(path))

    def test_reclaims_files_written_as_another_uid(self):
        for image in ("builder", "native"):
            with self.subTest(image=image):
                self.cid.unlink(missing_ok=True)
                result = subprocess.run(self.args(WRITE, image), cwd=self.tree, env=self.env,
                                        capture_output=True, text=True, timeout=30)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertNotIn("command not found", result.stderr)
                self.assert_owned()

    def test_reclaims_after_failed_command(self):
        result = subprocess.run(self.args(WRITE + '; exit 7'), cwd=self.tree, env=self.env,
                                capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 7, result.stderr)
        self.assert_owned()

    def test_host_can_extend_and_remove_container_tree(self):
        self.assertFalse((self.tree / "build").exists())
        result = subprocess.run(self.args('mkdir -p build/owner-test/b/c'), cwd=self.tree,
                                env=self.env, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        (self.tree / "build/owner-test/b/c/host").write_text("host")
        shutil.rmtree(self.tree / "build")
        self.assertFalse((self.tree / "build").exists())

    def test_reclaims_after_term(self):
        self.assert_termination("TERM", 143)

    def test_reclaims_after_int(self):
        self.assert_termination("INT", 130)

    def assert_termination(self, signal_name, exit_code):
        process = subprocess.Popen(self.args(WRITE + '; touch ready; sleep 60'), cwd=self.tree,
                                   env=self.env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            deadline = time.monotonic() + 15
            while not (self.tree / "ready").exists():
                if process.poll() is not None or time.monotonic() >= deadline:
                    self.fail("container command did not become ready")
                time.sleep(0.05)
            cid = self.owned_container()
            self.assertIsNotNone(cid)
            subprocess.run([self.docker, "kill", "--signal", signal_name, cid], check=True,
                           stdout=subprocess.DEVNULL)
            try:
                _, error = process.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                self.fail(signal_name + " did not finish the wrapper")
            self.assertEqual(process.returncode, exit_code, error)
            self.assert_owned()
        finally:
            if process.poll() is None:
                cid = self.owned_container()
                if cid:
                    subprocess.run([self.docker, "kill", "--signal", "KILL", cid], check=True,
                                   stdout=subprocess.DEVNULL)
                process.communicate(timeout=10)


if __name__ == "__main__":
    unittest.main()
