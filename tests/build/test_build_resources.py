"""Exercise resource readings with controlled kernel-file fixtures."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("build_resources", ROOT / "scripts/build-resources.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.cgroup = self.root / "cgroup"
        self.cgroup.mkdir()
        self.proc = self.root / "proc"
        (self.proc / "pressure").mkdir(parents=True)

    def test_reads_peak_events_and_host_psi(self):
        (self.cgroup / "memory.peak").write_text("123456\n")
        (self.cgroup / "memory.events").write_text("low 2\nhigh 1\nmax 0\noom 1\noom_kill 1\n")
        psi = "some avg10=0.25 avg60=0.10 avg300=0.05 total=12\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=1\n"
        (self.proc / "pressure/memory").write_text(psi)
        result = module.snapshot(proc_root=self.proc, cgroup_dir=self.cgroup)
        self.assertEqual(result["memoryPeakBytes"], 123456)
        self.assertEqual(result["memoryEvents"]["oom_kill"], 1)
        self.assertEqual(result["hostMemoryPSI"], psi)
        self.assertEqual(result["sources"]["memoryPeakBytes"], str(self.cgroup / "memory.peak"))

    def test_missing_readings_are_unknown_with_reasons(self):
        result = module.snapshot(proc_root=self.proc, cgroup_dir=self.cgroup)
        for name in ("memoryPeakBytes", "memoryEvents", "hostMemoryPSI"):
            self.assertIsNone(result[name])
            self.assertIn(name, result["unavailable"])

    def test_malformed_values_do_not_claim_measurements(self):
        (self.cgroup / "memory.peak").write_text("unknown\n")
        (self.cgroup / "memory.events").write_text("oom_kill invalid\n")
        result = module.snapshot(proc_root=self.proc, cgroup_dir=self.cgroup)
        self.assertIsNone(result["memoryPeakBytes"])
        self.assertIsNone(result["memoryEvents"])

    def test_snapshot_cli_writes_only_stderr(self):
        result = subprocess.run(["python3", str(ROOT / "scripts/build-resources.py"), "snapshot"],
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertIn("memoryPeakBytes", json.loads(result.stderr))


class LimitTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.proc = self.root / "proc"
        (self.proc / "self").mkdir(parents=True)
        self.mount = self.root / "groups"
        self.leaf = self.mount / "parent/leaf"
        self.leaf.mkdir(parents=True)
        (self.proc / "meminfo").write_text("MemAvailable: 33554432 kB\nSwapFree: 999999999 kB\n")
        (self.proc / "self/cgroup").write_text("0::/parent/leaf\n")
        (self.proc / "self/mountinfo").write_text(f"1 0 0:1 / {self.mount} rw - cgroup2 cgroup rw\n")
        for path in (self.mount, self.leaf.parent, self.leaf):
            (path / "cpu.max").write_text("max 100000\n")
            (path / "memory.max").write_text("max\n")
            (path / "memory.current").write_text("0\n")

    def select(self, kind="matrix", value="auto", cpus=4):
        return module.resource_limit(kind, value, proc_root=self.proc, affinity=set(range(cpus)))["count"]

    def test_auto_uses_one_two_three_and_seven(self):
        for cpus, wanted in ((1, 1), (2, 2), (4, 3), (8, 7)):
            self.assertEqual(self.select(cpus=cpus), wanted)

    def test_tighter_ancestor_cpu_quota_is_used(self):
        (self.leaf / "cpu.max").write_text("400000 100000\n")
        (self.leaf.parent / "cpu.max").write_text("250000 100000\n")
        self.assertEqual(self.select(), 2)
        with self.assertRaises(ValueError): self.select(value="3")

    def test_tighter_ancestor_memory_headroom_is_used(self):
        (self.leaf.parent / "memory.max").write_text(str(5 * 1024**3))
        (self.leaf.parent / "memory.current").write_text(str(2 * 1024**3))
        self.assertEqual(self.select(), 2)
        self.assertEqual(self.select(kind="compile"), 1)
        with self.assertRaises(ValueError): self.select(kind="compile", value="2")

    def test_physical_memory_is_the_other_upper_bound(self):
        (self.proc / "meminfo").write_text("MemAvailable: 3145728 kB\nSwapFree: 999999999 kB\n")
        (self.leaf / "memory.max").write_text(str(8 * 1024**3))
        self.assertEqual(self.select(), 2)
        self.assertEqual(self.select(kind="compile"), 1)

    def test_unknown_cgroup_limits_allow_at_most_one(self):
        (self.proc / "self/mountinfo").write_text("")
        self.assertEqual(self.select(), 1)
        with self.assertRaises(ValueError): self.select(value="2")

    def test_missing_physical_or_insufficient_single_budget_fails(self):
        for content in ("SwapFree: 999999999 kB\n", "MemAvailable: 2097151 kB\n"):
            (self.proc / "meminfo").write_text(content)
            with self.assertRaises(ValueError): self.select()

    def test_explicit_values_cannot_exceed_cpu_or_memory_limits(self):
        self.assertEqual(self.select(value="4"), 4)
        for value in ("0", "-1", "1.5", "bad", "5"):
            with self.assertRaises(ValueError): self.select(value=value)

    def test_v1_controller_limits_are_used(self):
        (self.proc / "self/cgroup").write_text("2:cpu,cpuacct:/parent/leaf\n3:memory:/parent/leaf\n")
        (self.proc / "self/mountinfo").write_text(f"1 0 0:1 / {self.mount} rw - cgroup cgroup rw,cpu,cpuacct,memory\n")
        for path in (self.mount, self.leaf.parent, self.leaf):
            (path / "cpu.cfs_quota_us").write_text("-1")
            (path / "cpu.cfs_period_us").write_text("100000")
            (path / "memory.limit_in_bytes").write_text(str(16 * 1024**3))
            (path / "memory.usage_in_bytes").write_text("0")
        (self.leaf.parent / "cpu.cfs_quota_us").write_text("200000")
        (self.leaf / "memory.limit_in_bytes").write_text(str(3 * 1024**3))
        self.assertEqual(self.select(), 2)

    def test_compile_budget_is_distinct_and_cli_stdout_is_only_a_count(self):
        self.assertEqual(self.select(kind="compile"), 4)
        self.assertEqual(self.select(), 3)
        result = subprocess.run(["python3", str(ROOT / "scripts/build-resources.py"), "limit", "matrix", "1"],
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "1\n")
        self.assertIn("memory", result.stderr.lower())


if __name__ == "__main__":
    unittest.main()
