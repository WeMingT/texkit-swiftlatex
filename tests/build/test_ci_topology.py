"""Exercise workflow validation, independent jobs and exact handoffs."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest import mock
import yaml


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("ci_topology", ROOT / "scripts/run-ci-topology.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
FIXTURE = ROOT / "tests/build/fixtures/topology-workflow.yml"


class TopologyTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.tree = self.root / "repo"
        (self.tree / ".github/workflows").mkdir(parents=True)
        self.workflow = yaml.safe_load(FIXTURE.read_text())
        self.commit_workflow()
        self.store = self.root / "artifacts"
        self.budget = {"phases": {name: [{"path": str(self.root), "peakAdditionalBytes": 1000000}]
                                  for name in ("engine", "gates", "publish")}}

    def commit_workflow(self):
        (self.tree / ".github/workflows/fixture.yml").write_text(yaml.safe_dump(self.workflow))
        if not (self.tree / ".git").exists():
            subprocess.run(["git", "init", "-q", str(self.tree)], check=True)
        subprocess.run(["git", "-C", str(self.tree), "add", ".github/workflows/fixture.yml"], check=True)
        subprocess.run(["git", "-C", str(self.tree), "-c", "user.name=Fixture",
                        "-c", "user.email=1+fixture@users.noreply.github.com", "commit", "-qm", "fixture"], check=True)
        self.sha = subprocess.check_output(["git", "-C", str(self.tree), "rev-parse", "HEAD"], text=True).strip()

    def run_topology(self, name="work", **kwargs):
        return module.run_topology(self.tree, self.sha, self.root / name, self.budget,
                                   workflow=".github/workflows/fixture.yml", **kwargs)

    def test_runs_jobs_in_needs_order(self):
        result = self.run_topology()
        self.assertEqual(result["state"], "passed")
        self.assertEqual([job["id"] for job in result["jobs"]], ["engine", "gates"])
        self.assertEqual(result["kind"], "cold")
        for name in ("engine", "gates"):
            self.assertTrue((self.root / "work/trees" / name / ".git").is_dir())

    def test_upload_strips_common_parent(self):
        for name, text in (("out/a/one.txt", "one"), ("out/b/two.txt", "two")):
            path = self.tree / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        names = module.upload(self.tree, self.store, "files", "out/a/one.txt\nout/b/two.txt", "error")
        self.assertEqual(names, ["a/one.txt", "b/two.txt"])
        self.assertEqual((self.store / "files/a/one.txt").read_text(), "one")

    def test_missing_upload_path_fails_when_no_file_matches(self):
        with self.assertRaises(ValueError):
            module.upload(self.tree, self.store, "files", "missing.txt", "error")

    def test_download_places_artifact_under_path(self):
        (self.tree / "one.txt").write_text("one")
        module.upload(self.tree, self.store, "files", "one.txt", "error")
        module.download(self.store, "files", self.tree, "build/incoming")
        self.assertEqual((self.tree / "build/incoming/one.txt").read_text(), "one")

    def reject_step(self, step):
        self.workflow["jobs"]["engine"]["steps"].append(step)
        self.commit_workflow()
        with self.assertRaises(ValueError):
            self.run_topology()
        self.assertFalse((self.root / "work/trees").exists())

    def test_unknown_action_fails(self):
        self.reject_step({"uses": "unknown/action@" + "a" * 40})

    def cache_step(self, restore=True):
        paths = '''src/.downloads/fontconfig-*.tar.gz
src/.downloads/expat-*.tar.gz
src/.downloads/gperf-*.tar.gz
src/noto-cjk/*.otf
src/noto-cjk/LICENSE
src/unihan/Unihan.zip
src/tex-sources/*.tar.xz
src/engine-v1/texfiles.tar.gz
src/engine-v1/pdftocairo.js
src/engine-v1/engine-manifest.json
src/engine-v2/engine-manifest.json
src/engine-v2/swiftlatexpdftex.worker.js
src/engine-v2/swiftlatexpdftex.fmt
src/engine-v2/pdftocairo.js
src/engine-v2/texfiles.tar.gz
'''
        key = "texkit-downloads-v1-${{ hashFiles('toolchain.lock.json', 'closure/tex-source-policy.json', 'release/tex-sources.json', 'scripts/fetch-sources.sh', 'scripts/tex-sources.py') }}"
        step = {'uses': 'actions/cache/' + ('restore' if restore else 'save') + '@caa296126883cff596d87d8935842f9db880ef25',
                'with': {'path': paths, 'key': key}}
        if restore: step['id'] = 'src-cache'
        else: step['if'] = "steps.src-cache.outputs.cache-hit != 'true'"
        return step

    def test_cache_actions_are_emulated_as_miss(self):
        self.workflow['jobs']['engine']['steps'][1:1] = [self.cache_step(), self.cache_step(False)]
        self.commit_workflow()
        result = self.run_topology()
        self.assertEqual(result['state'], 'passed')
        steps = result['jobs'][0]['steps']
        self.assertIs(steps[1]['cacheHit'], False)
        self.assertIs(steps[2]['noOp'], True)
        self.assertFalse((self.root / 'work/trees/engine/src').exists())
        self.assertFalse((self.root / 'work/cache').exists())

    def test_cache_parameters_and_conditions_fail_closed(self):
        for kind in ['action', 'id', 'key', 'path', 'condition', 'ordinary-id', 'ordinary-if']:
            with self.subTest(kind=kind):
                step = self.cache_step(kind != 'condition')
                if kind == 'action': step['uses'] = step['uses'].replace('caa296126883cff596d87d8935842f9db880ef25', 'a' * 40)
                if kind == 'id': step['id'] = 'other'
                if kind == 'key': step['with']['key'] += '-other'
                if kind == 'path': step['with']['path'] += '\nsrc/'
                if kind == 'condition': step['if'] = 'always()'
                if kind == 'ordinary-id': step = {'run': 'true', 'id': 'src-cache'}
                if kind == 'ordinary-if': step = {'run': 'true', 'if': "steps.src-cache.outputs.cache-hit != 'true'"}
                workflow = copy.deepcopy(self.workflow)
                workflow['jobs']['engine']['steps'].append(step)
                with self.assertRaises(ValueError): module.load_jobs(workflow)

    def test_save_without_matching_restore_is_rejected(self):
        workflow = copy.deepcopy(self.workflow)
        workflow['jobs']['engine']['steps'].insert(1, self.cache_step(False))
        with self.assertRaises(ValueError): module.load_jobs(workflow)

    def test_workflow_cache_members_are_verified_files_only(self):
        workflow = yaml.safe_load((ROOT / '.github/workflows/cjk-build.yml').read_text())
        restores = [step for name in ['engine', 'assets', 'gates'] for step in workflow['jobs'][name]['steps']
                    if step.get('uses', '').startswith('actions/cache/restore@')]
        self.assertEqual(len(restores), 3)
        for step in restores: self.assertEqual(step['with'], self.cache_step()['with'])
        saves = [step for job in workflow['jobs'].values() for step in job['steps']
                 if step.get('uses', '').startswith('actions/cache/save@')]
        self.assertEqual(len(saves), 1)
        self.assertEqual(saves[0]['with'], restores[0]['with'])
        fixture_spec = importlib.util.spec_from_file_location('cache_fixture', ROOT / 'tests/build/test_fetch_cache_mode.py')
        fixture_module = importlib.util.module_from_spec(fixture_spec)
        fixture_spec.loader.exec_module(fixture_module)
        fixture = fixture_module.DownloadCacheTests('test_verified_restored_files_do_not_use_network')
        fixture.setUp(); self.addCleanup(fixture.doCleanups)
        result = fixture.fetch(repair=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        wanted = {'src/.downloads/fontconfig-1.tar.gz', 'src/.downloads/expat-1.tar.gz', 'src/.downloads/gperf-1.tar.gz',
                  'src/noto-cjk/NotoSansCJKsc-Regular.otf', 'src/noto-cjk/LICENSE', 'src/unihan/Unihan.zip',
                  'src/tex-sources/latex.tar.xz', 'src/engine-v1/texfiles.tar.gz', 'src/engine-v1/pdftocairo.js',
                  'src/engine-v1/engine-manifest.json', 'src/engine-v2/engine-manifest.json',
                  'src/engine-v2/swiftlatexpdftex.worker.js', 'src/engine-v2/swiftlatexpdftex.fmt',
                  'src/engine-v2/pdftocairo.js', 'src/engine-v2/texfiles.tar.gz'}
        paths = restores[0]['with']['path'].splitlines()
        selected = {str(p.relative_to(fixture.root)) for pattern in paths for p in fixture.root.glob(pattern.strip())}
        self.assertEqual(selected, wanted)
        self.assertTrue(all((fixture.root / p).is_file() and not (fixture.root / p).is_symlink() for p in selected))
        # Every selected file must reach its actual pin check, not only match a glob.
        for path in sorted(wanted):
            target = fixture.root / path
            original = target.read_bytes()
            target.write_bytes(bytes([original[0] ^ 1]) + original[1:])
            font_tree = fixture.root / 'src/fontconfig'
            if font_tree.exists(): fixture_module.shutil.rmtree(font_tree)
            (fixture.root / 'events').write_text('')
            repaired = fixture.fetch(repair=True)
            self.assertEqual(repaired.returncode, 0, path + ': ' + repaired.stderr)
            self.assertEqual(target.read_bytes(), original, path)
            self.assertEqual(len(fixture.transfers()), 1, path)
        unsafe = fixture.root / 'src/noto-cjk/unverified.otf'
        unsafe.mkdir(); (unsafe / 'nested').write_text('must not be archived recursively')
        fixture_module.shutil.rmtree(fixture.root / 'src/fontconfig')
        self.assertNotEqual(fixture.fetch(repair=True).returncode, 0)
        self.assertTrue(unsafe.is_dir())

    def test_expression_in_run_fails(self):
        self.reject_step({"run": "echo ${{ github.sha }}"})

    def test_unsupported_step_key_fails(self):
        self.reject_step({"run": "true", "continue-on-error": True})

    def test_public_only_job_is_skipped(self):
        self.workflow["jobs"]["publish"] = {"needs": "gates", "runs-on": "ubuntu-latest", "if": module.PUBLISH_CONDITIONS[0],
                                              "steps": [{"uses": "irreversible/action@" + "a" * 40}]}
        self.commit_workflow()
        result = self.run_topology()
        self.assertEqual(result["jobs"][-1]["state"], "skipped")

    def test_job_name_or_repository_substring_cannot_skip_steps(self):
        self.workflow["jobs"]["publish"] = {"runs-on": "ubuntu-latest", "if": "github.repository == 'example/project'",
                                              "steps": [{"run": "true"}]}
        with self.assertRaises(ValueError):
            module.load_jobs(self.workflow)

    def test_checkout_and_retention_parameters_are_validated(self):
        self.workflow["jobs"]["engine"]["steps"][0]["with"]["ref"] = "other"
        with self.assertRaises(ValueError):
            module.load_jobs(self.workflow)

    def test_docker_build_is_blocked(self):
        self.workflow["jobs"]["engine"]["steps"][1] = {"run": "docker build ."}
        self.commit_workflow()
        result = self.run_topology()
        self.assertEqual(result["state"], "failed")
        self.assertEqual(result["jobs"][0]["steps"][-1]["exitCode"], 88)

    def test_gates_only_run_uses_given_artifacts(self):
        self.run_topology()
        result = self.run_topology("replay", jobs=["gates"], artifacts=self.root / "work/artifacts")
        self.assertEqual(result["state"], "passed")
        self.assertEqual(result["kind"], "diagnostic")
        self.assertFalse((self.root / "replay/trees/engine").exists())

    def test_failed_step_stops_and_keeps_tree(self):
        self.workflow["jobs"]["engine"]["steps"][1] = {"run": "touch failed-input; exit 7"}
        self.commit_workflow()
        result = self.run_topology()
        self.assertEqual(result["state"], "failed")
        self.assertTrue((self.root / "work/trees/engine/failed-input").exists())
        self.assertFalse((self.root / "work/trees/gates").exists())

    def test_reclaim_after_verified_handoff_before_next_checkout(self):
        results = self.root / "results.md"
        original_clone = module.clone_tree
        def clone(repo, commit, target):
            if target.name == "gates":
                self.assertFalse((target.parent / "engine").exists())
                self.assertIn("engine", results.read_text())
                self.assertTrue((self.root / "work/evidence/engine/verification.json").is_file())
            return original_clone(repo, commit, target)
        with mock.patch.object(module, "ensure_inactive", return_value=[(100, "ssh-agent")]), mock.patch.object(module, "clone_tree", side_effect=clone):
            result = self.run_topology(reclaim_success=True, results=results)
        self.assertEqual(result["state"], "passed")
        self.assertTrue(all(job["reclaimed"] for job in result["jobs"]))
        for job in result["jobs"]:
            evidence = json.loads((self.root / "work/evidence" / job["id"] / "inactivity.json").read_text())
            self.assertEqual(evidence["beforeArchive"], [[100, "ssh-agent"]])
            self.assertEqual(evidence["beforeDelete"], [[100, "ssh-agent"]])
            self.assertEqual(job["inactivity"], evidence)

    def test_active_container_prevents_reclaim_and_next_job(self):
        with mock.patch.object(module, "ensure_inactive", side_effect=ValueError("active container")):
            result = self.run_topology(reclaim_success=True, results=self.root / "results.md")
        self.assertEqual(result["state"], "blocked")
        self.assertTrue((self.root / "work/trees/engine").exists())
        self.assertFalse((self.root / "work/trees/gates").exists())

    def test_corrupt_archive_prevents_reclaim_and_next_job(self):
        original_verify = module.verify_archive
        def corrupt(path, selected):
            path.write_bytes(b"corrupt")
            return original_verify(path, selected)
        with mock.patch.object(module, "ensure_inactive", return_value=[]), mock.patch.object(module, "verify_archive", side_effect=corrupt):
            result = self.run_topology(reclaim_success=True, results=self.root / "results.md")
        self.assertEqual(result["state"], "blocked")
        self.assertTrue((self.root / "work/trees/engine").exists())
        self.assertFalse((self.root / "work/trees/gates").exists())

    def test_inactivity_rejects_readable_process_references(self):
        proc = self.root / "proc"
        (proc / "self").mkdir(parents=True)
        (proc / "self/mountinfo").write_text("")
        pid = proc / "100"
        (pid / "fd").mkdir(parents=True)
        (pid / "stat").write_text("100 (fixture) S 1 100 100 0\n")
        (pid / "cwd").symlink_to(self.root)
        (pid / "root").symlink_to("/")
        (pid / "maps").write_text("")
        for kind in ("cwd", "fd", "maps"):
            with self.subTest(kind=kind):
                (pid / "cwd").unlink()
                (pid / "cwd").symlink_to(self.tree if kind == "cwd" else self.root)
                (pid / "fd/3").unlink(missing_ok=True)
                if kind == "fd":
                    (pid / "fd/3").symlink_to(self.tree / "file")
                (pid / "maps").write_text("1000-2000 r--p 0 0:0 0 " + str(self.tree / "file") + "\n" if kind == "maps" else "")
                with self.assertRaisesRegex(ValueError, "active process"):
                    module.ensure_inactive(self.tree, proc_root=proc)

    def test_inactivity_rejects_a_container_mounting_an_ancestor(self):
        proc = self.root / "proc"
        (proc / "self").mkdir(parents=True)
        (proc / "self/mountinfo").write_text("")
        replies = ["container\n", json.dumps([{"Id": "container", "Mounts": [{"Source": str(self.root)}]}])]
        with mock.patch.object(module.subprocess, "check_output", side_effect=replies):
            with self.assertRaisesRegex(ValueError, "active container"):
                module.ensure_inactive(self.tree, proc_root=proc)

    def unreadable_process_fixture(self, comm):
        proc = self.root / "proc"
        (proc / "self").mkdir(parents=True)
        (proc / "self/mountinfo").write_text("")
        pid = proc / "100"
        pid.mkdir()
        (pid / "stat").write_text("100 (fixture) S 1 100 100 0\n")
        (pid / "comm").write_text(comm + "\n")
        actual_readlink = module.os.readlink
        def readlink(path, *args, **kwargs):
            if Path(path) == pid / "cwd":
                raise PermissionError("same-user inspection denied")
            return actual_readlink(path, *args, **kwargs)
        return proc, pid, readlink

    def test_unreadable_session_helpers_are_covered_and_recorded(self):
        proc, pid, readlink = self.unreadable_process_fixture("systemd")
        for comm in ("systemd", "(sd-pam)", "ssh-agent", "sshd-session", "sshd"):
            with self.subTest(comm=comm):
                (pid / "comm").write_text(comm + "\n")
                with mock.patch.object(module.os, "readlink", side_effect=readlink), mock.patch.object(module.subprocess, "check_output", return_value=""):
                    self.assertEqual(module.ensure_inactive(self.tree, proc_root=proc), [(100, comm)])

    def test_unreadable_other_process_fails_closed(self):
        proc, pid, readlink = self.unreadable_process_fixture("writer")
        with mock.patch.object(module.os, "readlink", side_effect=readlink):
            with self.assertRaisesRegex(ValueError, "inaccessible process"):
                module.ensure_inactive(self.tree, proc_root=proc)

    def test_unreadable_process_with_unreadable_comm_fails_closed(self):
        proc, pid, readlink = self.unreadable_process_fixture("ssh-agent")
        (pid / "comm").chmod(0)
        with mock.patch.object(module.os, "readlink", side_effect=readlink):
            with self.assertRaisesRegex(ValueError, "inaccessible process"):
                module.ensure_inactive(self.tree, proc_root=proc)

    def test_terminated_process_has_no_live_userspace_references(self):
        proc, pid, readlink = self.unreadable_process_fixture("client")
        (pid / "stat").write_text("100 (client) Z 1 100 100 0\n")
        with mock.patch.object(module.subprocess, "check_output", return_value=""):
            self.assertEqual(module.ensure_inactive(self.tree, proc_root=proc), [])

    def test_disappeared_process_is_not_a_surviving_inspection_gap(self):
        proc = self.root / "proc"
        (proc / "self").mkdir(parents=True)
        (proc / "self/mountinfo").write_text("")
        actual_iterdir = module.Path.iterdir
        def iterdir(path):
            return iter([proc / "100"]) if path == proc else actual_iterdir(path)
        with mock.patch.object(module.Path, "iterdir", iterdir), mock.patch.object(module.subprocess, "check_output", return_value=""):
            self.assertEqual(module.ensure_inactive(self.tree, proc_root=proc), [])

    def test_retired_descriptor_does_not_skip_remaining_process_checks(self):
        proc, pid, readlink = self.unreadable_process_fixture("writer")
        (pid / "cwd").symlink_to(self.root)
        (pid / "root").symlink_to("/")
        (pid / "fd").mkdir()
        (pid / "maps").write_text("")
        actual_iterdir = module.Path.iterdir
        def iterdir(path):
            return iter([pid / "fd/3"]) if path == pid / "fd" else actual_iterdir(path)
        with mock.patch.object(module.Path, "iterdir", iterdir), mock.patch.object(module.subprocess, "check_output", return_value=""):
            self.assertEqual(module.ensure_inactive(self.tree, proc_root=proc), [])
            (pid / "maps").write_text("1000-2000 r--p 0 0:0 0 " + str(self.tree / "file") + "\n")
            with self.assertRaisesRegex(ValueError, "active process mapping"):
                module.ensure_inactive(self.tree, proc_root=proc)

    def test_replay_wrong_sha_or_modified_bytes_is_rejected(self):
        self.run_topology()
        store = self.root / "work/artifacts"
        handoff = json.loads((store / "handoff.json").read_text())
        handoff["commit"] = "0" * 40
        (store / "handoff.json").write_text(json.dumps(handoff))
        with self.assertRaises(ValueError):
            self.run_topology("wrong", jobs=["gates"], artifacts=store)
        handoff["commit"] = self.sha
        (store / "handoff.json").write_text(json.dumps(handoff))
        (store / "fixture-output/one.txt").write_text("modified")
        with self.assertRaises(ValueError):
            self.run_topology("modified", jobs=["gates"], artifacts=store)

    def test_replay_inputs_are_read_only(self):
        self.run_topology()
        store = self.root / "work/artifacts"
        before = {str(p.relative_to(store)): p.read_bytes() for p in store.rglob("*") if p.is_file()}
        self.run_topology("replay", jobs=["gates"], artifacts=store)
        after = {str(p.relative_to(store)): p.read_bytes() for p in store.rglob("*") if p.is_file()}
        self.assertEqual(before, after)


if __name__ == "__main__":
    unittest.main()
