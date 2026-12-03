"""Verify disk supervision, identity and container launch guards."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time
import unittest
from unittest import mock


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("run_build_task", ROOT / "scripts/run-build-task.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SupervisionTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.tree = self.root / "tree"
        self.tree.mkdir()
        subprocess.run(["git", "init", "-q", str(self.tree)], check=True)
        subprocess.run(["git", "-C", str(self.tree), "-c", "user.name=Fixture",
                        "-c", "user.email=1+fixture@users.noreply.github.com", "commit", "--allow-empty", "-qm", "fixture"], check=True)
        self.sha = subprocess.check_output(["git", "-C", str(self.tree), "rev-parse", "HEAD"], text=True).strip()
        self.env = dict(os.environ, TEXKIT_SOURCE_COMMIT=self.sha)
        self.run = self.root / "run"
        self.budget = {"phases": {"fixture": [{"path": str(self.root), "peakAdditionalBytes": 100}]}}

    def supervise(self, command, **kwargs):
        return module.supervise(["bash", "-c", command], self.tree, self.env, self.run,
                                "fixture", self.budget, **kwargs)

    def test_insufficient_budget_never_starts(self):
        with mock.patch.object(module, "available_bytes", return_value=module.START_RESERVE + 99):
            code = self.supervise("touch started")
        self.assertNotEqual(code, 0)
        self.assertFalse((self.tree / "started").exists())
        self.assertEqual(json.loads((self.run / "status.json").read_text())["state"], "blocked")

    def test_success_records_identity_and_preserves_tree(self):
        code = self.supervise("printf success")
        self.assertEqual(code, 0)
        result = json.loads((self.run / "status.json").read_text())
        self.assertEqual(result["state"], "passed")
        self.assertEqual(result["commit"], self.sha)
        for key in ("schemaVersion", "runId", "pid", "bootId", "processStart", "phase", "step", "updatedAt", "log", "minimumAvailableBytes", "artifacts"):
            self.assertIn(key, result)
        self.assertEqual(Path(result["log"]).read_text(), "success")
        self.assertTrue(self.tree.is_dir())

    def test_low_water_stops_only_the_owned_process_group(self):
        outside = subprocess.Popen(["sleep", "15"])
        self.addCleanup(lambda: (outside.terminate(), outside.wait()) if outside.poll() is None else None)
        reads = iter([module.START_RESERVE + 10000, module.START_RESERVE + 10000,
                      module.START_RESERVE - 1])
        with mock.patch.object(module, "available_bytes", side_effect=lambda path: next(reads, module.START_RESERVE - 1)):
            code = self.supervise('trap "echo stopped; exit 143" TERM; touch started; sleep 15', sample_seconds=0.05)
        self.assertNotEqual(code, 0)
        self.assertTrue((self.tree / "started").exists())
        self.assertIsNone(outside.poll())
        record = json.loads((self.run / "status.json").read_text())
        self.assertEqual(record["reason"], "disk low water")

    def test_status_is_published_atomically(self):
        path = self.root / "state.json"
        module.atomic_json(path, {"n": 0, "payload": "x" * 10000})
        failures = []
        def writer():
            for n in range(100):
                module.atomic_json(path, {"n": n, "payload": "x" * 10000})
        thread = threading.Thread(target=writer)
        thread.start()
        while thread.is_alive():
            try:
                self.assertEqual(len(json.loads(path.read_text())["payload"]), 10000)
            except Exception as error:
                failures.append(error)
        thread.join()
        self.assertEqual(failures, [])

    def test_stale_identity_is_not_restarted(self):
        self.run.mkdir()
        module.atomic_json(self.run / "status.json", {"state": "running", "pid": os.getpid(),
                                                     "bootId": "old", "processStart": "wrong"})
        with self.assertRaises(ValueError):
            self.supervise("touch started")
        self.assertFalse((self.tree / "started").exists())

    def test_exit_137_without_oom_evidence_is_unknown(self):
        self.assertEqual(self.supervise("exit 137"), 137)
        record = json.loads((self.run / "status.json").read_text())
        self.assertIsNone(record["oom"])
        self.assertIn("oom", record["unavailable"])

    def test_oom_requires_attributable_events_and_missing_tail_stays_unknown(self):
        container = {"id": "a" * 64, "oomKilled": False}
        start = {"containerHostname": "a" * 12, "label": "start", "memoryEvents": {"oom_kill": 0}}
        end = {"containerHostname": "a" * 12, "label": "end", "memoryEvents": {"oom_kill": 1}}
        self.assertIs(module.classify_oom([start, end], [container]), True)
        self.assertIsNone(module.classify_oom([start], [container]))
        end["memoryEvents"]["oom_kill"] = 0
        self.assertIs(module.classify_oom([start, end], [container]), False)
        end["containerHostname"] = "b" * 12
        self.assertIsNone(module.classify_oom([start, end], [container]))

    def test_docker_build_and_image_mutations_are_blocked(self):
        for command in ("docker build .", "docker pull image", "docker system prune", "docker image rm image"):
            with self.subTest(command=command):
                run = self.root / ("run-" + str(len(list(self.root.iterdir()))))
                code = module.supervise(["bash", "-c", command], self.tree, self.env, run, "fixture", self.budget)
                self.assertEqual(code, 88)

    def test_same_volume_is_not_charged_twice(self):
        budget = {"phases": {"fixture": [{"path": str(self.root), "peakAdditionalBytes": 100},
                                           {"path": str(self.tree), "peakAdditionalBytes": 200}]}}
        with mock.patch.object(module, "available_bytes", return_value=module.START_RESERVE + 200):
            volumes = module.check_budget(budget, "fixture")
        self.assertEqual(len(volumes), 1)
        self.assertEqual(volumes[0]["peakAdditionalBytes"], 200)


class DockerLaunchTests(unittest.TestCase):
    def test_mutation_rejects_every_unregistered_target(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            guard = root / "guard"
            (guard / "containers").mkdir(parents=True)
            fake = root / "docker"
            fake.write_text('#!/usr/bin/env python3\nimport json, pathlib, sys\n'
                            'if sys.argv[1]=="inspect": print(json.dumps([{"Id":"a"*64,"Config":{"Labels":{"texkit.run":"fixture"}},"Mounts":[],"State":{"Running":False}}]))\n'
                            'else: (pathlib.Path(__file__).parent/"mutated").touch()\n')
            fake.chmod(0o755)
            module.atomic_json(guard / "config.json", {"runId": "fixture", "docker": str(fake)})
            module.atomic_json(guard / "containers/owned.json", {"id": "a" * 64, "mountSources": [], "complete": False})
            self.assertEqual(module.docker_proxy(guard, ["kill", "a" * 64, "unregistered"]), 88)
            self.assertFalse((root / "mutated").exists())

    def test_in_flight_create_is_not_started_after_gate_closes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            guard = root / "guard"
            guard.mkdir()
            fake = root / "docker"
            fake.write_text('#!/usr/bin/env python3\nimport json, pathlib, sys, time\n'
                            'root=pathlib.Path(__file__).parent\n'
                            'if sys.argv[1]=="create":\n'
                            ' (root/"creating").touch(); time.sleep(.3); print("a"*64)\n'
                            'elif sys.argv[1]=="start": (root/"started").touch()\n'
                            'elif sys.argv[1]=="inspect":\n'
                            ' print(json.dumps([{"Id":"a"*64,"Config":{"Labels":{"texkit.run": "fixture"}},"Mounts":[],"State":{"Running":False,"OOMKilled":False}}]))\n')
            fake.chmod(0o755)
            config = {"runId": "fixture", "docker": str(fake), "guard": str(guard), "allowedImages": ["fixture-image"]}
            module.atomic_json(guard / "config.json", config)
            command = ["python3", str(ROOT / "scripts/run-build-task.py"), "docker-proxy", str(guard), "run", "--rm", "fixture-image", "true"]
            process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            deadline = time.monotonic() + 5
            while not (root / "creating").exists():
                if time.monotonic() > deadline: self.fail("create did not start")
                time.sleep(.01)
            (guard / "closed").touch()
            _, error = process.communicate(timeout=5)
            self.assertNotEqual(process.returncode, 0, error)
            self.assertFalse((root / "started").exists())


if __name__ == "__main__":
    unittest.main()
