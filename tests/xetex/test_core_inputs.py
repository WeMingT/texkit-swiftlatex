#!/usr/bin/env python3
"""Verify the pinned core assets and exact XeTeX path/byte correspondence."""
import argparse
import base64
import copy
import hashlib
import io
import json
import re
from pathlib import Path
import runpy
import subprocess
import sys
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
ASSET_NAMES = ("swiftlatexpdftex.worker.js", "swiftlatexpdftex.fmt",
               "pdftocairo.js", "texfiles.tar.gz")
MAP_PATH = "fonts/map/pdftex/updmap/pdftex.map"
MAP_TRANSFORM = "trim-font-map-v1"
trim_font_map = runpy.run_path(str(ROOT / "scripts/trim-font-map.py"))["trim_font_map"]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def safe_path(path, flat=False):
    require(isinstance(path, str) and path and not path.startswith("/")
            and not any(c in path for c in "\\\0\t\r\n")
            and all(p not in ("", ".", "..") for p in path.split("/"))
            and (not flat or "/" not in path), f"unsafe core path: {path!r}")
    return path


def verify_assets(lock, directory):
    pins = lock["engineV2Assets"]
    require(list(pins) == list(ASSET_NAMES), "core asset set/order mismatch")
    fingerprint = digest(("".join(pins[n]["sha256"] for n in ASSET_NAMES) + "2025").encode())
    require(fingerprint == lock["engineV2Fingerprint"], "core fingerprint mismatch")
    raw = (directory / "engine-manifest.json").read_bytes()
    require(digest(raw) == lock["engineV2ManifestSha256"], "core manifest SHA mismatch")
    manifest = json.loads(raw)
    require(manifest["engineVersion"] == "swiftpdftex-v2", "core version mismatch")
    require(manifest["fingerprint"] == fingerprint, "manifest fingerprint mismatch")
    require(manifest["baseUrl"] == lock["engineV2BaseUrl"], "core base URL mismatch")
    require([a["name"] for a in manifest["assets"]] == list(ASSET_NAMES), "manifest asset set/order mismatch")
    for asset in manifest["assets"]:
        name = asset["name"]
        data = (directory / name).read_bytes()
        for actual, field in ((len(data), "bytes"), (digest(data), "sha256")):
            require(actual == pins[name][field] == asset[field], f"core {name} {field} mismatch")
    return manifest


def core_members(archive, expected_count=1416):
    members = {}
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
        for member in tar:
            if member.isdir():
                require(member.name in (".", "./"), "unexpected core directory")
                continue
            require(member.isfile(), "non-regular core member")
            name = safe_path(member.name.removeprefix("./"), flat=True)
            require(name not in members, f"duplicate core member: {name}")
            members[name] = tar.extractfile(member).read()
    require(len(members) == expected_count, "core member count mismatch")
    return members


def verify_mapping(core, mapping, view, installed):
    require(len(mapping) == len(core), "core mapping count mismatch")
    names, targets = set(), set()
    for entry in mapping:
        name = safe_path(entry["name"], flat=True)
        path = safe_path(entry["path"])
        require(name in core and name not in names, f"unknown/duplicate core mapping: {name}")
        require(path not in targets, f"duplicate core target: {path}")
        names.add(name)
        targets.add(path)
        output = entry["mapped"]
        require(output in (path, "-"), f"invalid mapped target: {name}")
        content = (view / path).read_bytes()
        if content == core[name]:
            require(output == path, f"unnecessary core override: {name}")
        else:
            declaration = installed.get(path, {})
            require(output == "-" and declaration.get("overridesCore") == name
                    and declaration.get("outputSha256" if declaration.get("transform")
                                        else "sha256") == digest(content),
                    f"unregistered core difference: {name} -> {path}")
    require(names == set(core), "incomplete core mapping")


def verify_map_options(options, installed):
    require(set(options) == {"path", "transform", "sourceSha256"}
            and options["path"] == MAP_PATH and options["transform"] == MAP_TRANSFORM,
            "undeclared font map transformation")
    require({p for p, entry in installed.items() if entry.get("transform")} == {MAP_PATH},
            "undeclared installed map transformation")
    entry = installed.get(MAP_PATH, {})
    require(entry.get("transform") == MAP_TRANSFORM
            and entry.get("sha256") == options["sourceSha256"],
            "font map source declaration mismatch")


def transformed_map(source, options, names, core_names):
    require(digest(source) == options["sourceSha256"], "frozen font map source SHA mismatch")
    require(names == sorted(set(names)) and all(safe_path(n, flat=True).endswith(".tfm")
                                             for n in names), "invalid TFM inventory")
    require(set(n for n in core_names if n.endswith(".tfm")) <= set(names), "missing core TFM")
    return trim_font_map(source, {name.encode() for name in names})


def map_generation(root, core, paths=None):
    options = json.loads((root / "config/xetex/map-options.json").read_text())
    installed = json.loads((root / "config/xetex/installed-state.json").read_text())
    verify_map_options(options, installed)
    source = (root / "build/xetex/map-sources/pdftex.map").read_bytes()
    if paths is None:
        paths = (root / "closure/xetex-closure-list.txt").read_text().splitlines()
    for path in paths:
        safe_path(path)
        if path.endswith(".tfm"):
            require((root / "build/xetex/texmf-view" / path).is_file(), f"missing closure TFM: {path}")
    names = sorted({n for n in core if n.endswith(".tfm")}
                   | {Path(p).name for p in paths if p.endswith(".tfm")})
    output = transformed_map(source, options, names, core)
    report = {**options, "tfmNames": names, "outputSha256": digest(output),
              "outputBytes": len(output), "records": output.count(b"\n")}
    return output, report


def apply_generated_map(root, core, write_report=False):
    output, report = map_generation(root, core)
    (root / "build/xetex/texmf-view" / MAP_PATH).write_bytes(output)
    if write_report:
        (root / "build/cjk/map-report.json").write_text(json.dumps(report, indent=2) + "\n")
    return report


def verify_generated_map(root, core):
    output, report = map_generation(root, core)
    require(json.loads((root / "build/cjk/map-report.json").read_text()) == report,
            "font map generation record mismatch")
    require((root / "build/xetex/texmf-view" / MAP_PATH).read_bytes() == output,
            "font map generated output mismatch")
    return report


def verify_case_inventory(inventory, core_sources, cjk_sources, counts=(68, 142, 32)):
    require(inventory.get("schemaVersion") == 1, "case inventory schema mismatch")
    core, cjk = inventory["coreCases"], inventory["cjkCases"]
    require(len(core) == counts[0] and len(cjk) == counts[1], "case inventory count mismatch")
    require(len({c["path"] for c in core}) == len(core)
            and {c["path"] for c in core} == set(core_sources), "unknown/missing/duplicate core input")
    require(len({c["id"] for c in core + cjk}) == len(core) + len(cjk), "duplicate case ID")
    require({c["id"] for c in cjk} == set(cjk_sources), "unknown/missing CJK input")
    for entry in core:
        path = safe_path(entry["path"])
        require(entry["id"] == "core-" + Path(path).stem, "core case ID/path mismatch")
        require(entry["sourceSha256"] == digest(core_sources[path]), "core input SHA mismatch")
        require(bool(re.fullmatch(r"[0-9a-f]{64}", entry.get("documentSha256", ""))), "missing core document SHA")
        require(entry["wrapper"]["kind"] == "preserve-class-and-body"
                and entry["wrapper"]["documentDeclaration"].startswith("\\documentclass"),
                "core wrapper rule mismatch")
        packages = ["pgfplots"] if entry["id"] in (
            "core-60-unsupported-clickable", "core-71-limit-legend-ref") else []
        require(entry["wrapper"].get("packages") == packages, "core wrapper package mismatch")
        require(bool(entry["basis"]), "missing core expectation basis")
        expect = entry["expect"]
        require(expect["status"] in ("ok", "limitation", "tex-error", "no-output"), "unknown core status")
        if expect["status"] in ("ok", "limitation"):
            require(isinstance(expect["pages"], int) and expect["pages"] > 0
                    and isinstance(expect["fontFaces"], list), "missing core PDF expectation")
            require(set(expect.get("svgSize", {})) == {"width", "height"}
                    and all(isinstance(v, (int, float)) and v > 0 for v in expect["svgSize"].values()),
                    "missing core SVG size expectation")
        if expect["status"] == "limitation":
            require(bool(expect.get("limitations")), "missing limitation evidence")
        if expect["status"] == "tex-error":
            require(bool(expect.get("firstError")), "missing core first error")
        for item in expect.get("warnings", []):
            require(bool(item.get("pattern")) and bool(item.get("reason")), "empty warning evidence")
        for item in expect.get("limitations", []):
            require(bool(item.get("reason")) and (bool(item.get("logPattern"))
                                                  or item.get("pages", 0) > 1), "empty limitation evidence")
    for entry in cjk:
        require(entry == cjk_sources[entry["id"]], "CJK source/wrapper SHA mismatch")
    original = inventory["originalCoreCases"]
    require(len(original) == (counts[2] if len(counts) == 3 else counts[0])
            and len({c["id"] for c in original}) == len(original), "original core coverage mismatch")
    current = {c["id"]: c for c in core}
    for entry in original:
        require(entry["id"] in current and entry["path"] == current[entry["id"]]["path"],
                "missing original core input")
        require(entry["currentSourceSha256"] == current[entry["id"]]["sourceSha256"], "original core current SHA mismatch")
        require(bool(re.fullmatch(r"[0-9a-f]{64}", entry["sourceSha256"])), "invalid original core SHA")
        require(entry["sourceSha256"] == entry["currentSourceSha256"] or bool(entry.get("sourceChangeReason")),
                "unregistered original source change")


def verify_main_expectations(inventory, main):
    require(inventory.get("runtimeExcludedPaths") == [
        "fonts/tfm/public/latex-fonts/line10.tfm",
        "fonts/type1/public/amsfonts/latxfont/line10.pfb",
        "tex/latex/cancel/cancel.sty"], "runtime support boundary mismatch")
    core = {entry["id"]: entry for entry in inventory["coreCases"]}
    for name, expectation in main.items():
        require("core-" + name in core, "missing main case")
        entry = core["core-" + name]
        if expectation["expect"] == "success":
            continue
        status = "limitation" if expectation["expect"] == "limitation" else "tex-error"
        require(entry["expect"]["status"] == status, f"main non-success promoted: {name}")
        if name == "53-cancel":
            require(entry["expect"].get("firstErrorPattern") == expectation["logPattern"],
                    "cancel first error differs from main")
            require(entry.get("nativeReference", {}).get("mode") == "reference-only",
                    "missing native cancel reference")
    for entry in core.values():
        reference = entry.get("nativeReference")
        if reference is not None:
            require(entry["id"] == "core-53-cancel" and entry["expect"]["status"] == "tex-error"
                    and reference.get("mode") == "reference-only"
                    and reference["expect"]["status"] == "ok" and bool(reference.get("reason")),
                    "unexpected native-only reference")


def verify_case_inputs(root):
    inventory = json.loads((root / "tests/xetex/core-expectations.json").read_text())
    sources = {p.relative_to(root).as_posix(): p.read_bytes()
               for directory in ("tests/corpus", "tests/spike-corpus")
               for p in (root / directory).glob("*.tex")}
    code = """import {CASES} from './tests/xetex/cases.mjs';
import {assembleMatrixDocument} from './tests/xetex/matrix.mjs';
import {createHash} from 'node:crypto';
const hash=s=>createHash('sha256').update(s).digest('hex');
console.log(JSON.stringify(CASES.map(c=>({id:c.id,sourceSha256:hash(c.raw??c.body),
documentSha256:hash(assembleMatrixDocument(c))}))));"""
    cjk = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", code], cwd=root, text=True))
    verify_case_inventory(inventory, sources, {c["id"]: c for c in cjk})
    verify_main_expectations(inventory, json.loads((root / "tests/corpus/expectations.json").read_text())["cases"])
    print(f"PASS case inventory: {len(cjk)} CJK + {len(sources)} core; exact IDs and source SHA")


class CoreInputTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name)
        assets = {n: {"sha256": digest(n.encode()), "bytes": len(n)} for n in ASSET_NAMES}
        fingerprint = digest(("".join(a["sha256"] for a in assets.values()) + "2025").encode())
        manifest = {"engineVersion": "swiftpdftex-v2", "fingerprint": fingerprint,
                    "baseUrl": "https://example.org/engine-v2/",
                    "assets": [{"name": n, **a} for n, a in assets.items()]}
        raw = json.dumps(manifest).encode()
        self.lock = {"engineV2Assets": assets, "engineV2Fingerprint": fingerprint,
                     "engineV2ManifestSha256": digest(raw), "engineV2BaseUrl": manifest["baseUrl"]}
        (self.directory / "engine-manifest.json").write_bytes(raw)
        for name in ASSET_NAMES:
            (self.directory / name).write_bytes(name.encode())
        self.core = {"a.sty": b"a", "b.sty": b"b"}
        self.mapping = [{"name": n, "path": "tex/" + n, "mapped": "tex/" + n} for n in self.core]
        (self.directory / "tex").mkdir()
        for name, data in self.core.items():
            (self.directory / "tex" / name).write_bytes(data)

    def test_valid_assets(self):
        verify_assets(self.lock, self.directory)

    def test_identity_drift(self):
        for key in ("engineV2Fingerprint", "engineV2ManifestSha256"):
            with self.subTest(key=key):
                lock = copy.deepcopy(self.lock)
                lock[key] = "0" * 64
                with self.assertRaises(ValueError):
                    verify_assets(lock, self.directory)

    def test_asset_drift(self):
        for name in ASSET_NAMES:
            for field in ("bytes", "sha256"):
                with self.subTest(name=name, field=field):
                    lock = copy.deepcopy(self.lock)
                    lock["engineV2Assets"][name][field] = 0 if field == "bytes" else "0" * 64
                    with self.assertRaises(ValueError):
                        verify_assets(lock, self.directory)
            original = (self.directory / name).read_bytes()
            (self.directory / name).write_bytes(original + b"poison")
            with self.assertRaises(ValueError):
                verify_assets(self.lock, self.directory)
            (self.directory / name).write_bytes(original)

    def test_manifest_content_drift(self):
        original = (self.directory / "engine-manifest.json").read_bytes()
        for field, value in (("engineVersion", "swiftpdftex-v1"),
                             ("fingerprint", "0" * 64),
                             ("baseUrl", "https://example.org/other/"),
                             ("assets", [])):
            with self.subTest(field=field):
                manifest = json.loads(original)
                manifest[field] = value
                raw = json.dumps(manifest).encode()
                lock = copy.deepcopy(self.lock)
                lock["engineV2ManifestSha256"] = digest(raw)
                (self.directory / "engine-manifest.json").write_bytes(raw)
                with self.assertRaises(ValueError):
                    verify_assets(lock, self.directory)
        (self.directory / "engine-manifest.json").write_bytes(original)

    def archive(self, names):
        out = io.BytesIO()
        with tarfile.open(fileobj=out, mode="w:gz") as tar:
            for name in names:
                entry = tarfile.TarInfo(name)
                entry.size = 1
                tar.addfile(entry, io.BytesIO(b"x"))
        return out.getvalue()

    def test_core_inventory(self):
        self.assertEqual(len(core_members(self.archive(["./a.sty", "./b.sty"]), 2)), 2)
        for names in (["a.sty"], ["a.sty", "b.sty", "c.sty"], ["a.sty", "a.sty"],
                      ["../a.sty", "b.sty"], ["/a.sty", "b.sty"], ["tex/a.sty", "b.sty"]):
            with self.subTest(names=names), self.assertRaises(ValueError):
                core_members(self.archive(names), 2)

    def test_mapping_boundaries(self):
        verify_mapping(self.core, self.mapping, self.directory, {})
        for mapping in (self.mapping[:1], self.mapping + [self.mapping[0]],
                        [self.mapping[0], self.mapping[0]],
                        [self.mapping[0], {**self.mapping[1], "name": "c.sty"}],
                        [self.mapping[0], {**self.mapping[1], "path": "../b.sty"}],
                        [self.mapping[0], {**self.mapping[1], "path": "tex/a.sty"}]):
            with self.subTest(mapping=mapping), self.assertRaises(ValueError):
                verify_mapping(self.core, mapping, self.directory, {})

    def test_byte_difference_requires_exact_declaration(self):
        path = "tex/a.sty"
        (self.directory / path).write_bytes(b"changed")
        mapping = [{**self.mapping[0], "mapped": "-"}, self.mapping[1]]
        for installed in ({}, {path: {"overridesCore": "b.sty", "sha256": digest(b"changed")}},
                          {path: {"overridesCore": "a.sty", "sha256": digest(b"wrong")}}):
            with self.subTest(installed=installed), self.assertRaises(ValueError):
                verify_mapping(self.core, mapping, self.directory, installed)
        verify_mapping(self.core, mapping, self.directory,
                       {path: {"overridesCore": "a.sty", "sha256": digest(b"changed")}})
        with self.assertRaises(ValueError):
            verify_mapping(self.core, mapping, self.directory,
                           {path: {"overridesCore": "a.sty", "transform": MAP_TRANSFORM,
                                   "sha256": digest(b"changed")}})
        verify_mapping(self.core, mapping, self.directory,
                       {path: {"overridesCore": "a.sty", "transform": MAP_TRANSFORM,
                               "sha256": digest(b"source"), "outputSha256": digest(b"changed")}})

    def test_identical_bytes_cannot_be_overridden(self):
        mapping = [{**self.mapping[0], "mapped": "-"}, self.mapping[1]]
        with self.assertRaises(ValueError):
            verify_mapping(self.core, mapping, self.directory,
                           {"tex/a.sty": {"overridesCore": "a.sty", "sha256": digest(b"a")}})

    def test_map_transformation_boundaries(self):
        source = b"% comment\r\na PS <a.pfb\r\nb PS <b.pfb\r\nmissing PS\r\n"
        options = {"path": MAP_PATH, "transform": MAP_TRANSFORM, "sourceSha256": digest(source)}
        installed = {MAP_PATH: {"sha256": digest(source), "transform": MAP_TRANSFORM}}
        verify_map_options(options, installed)
        self.assertEqual(transformed_map(source, options, ["a.tfm", "b.tfm"], ["a.tfm"]),
                         b"a PS <a.pfb\nb PS <b.pfb\n")
        for bad in ({**options, "path": "other.map"}, {**options, "transform": "unknown"},
                    {**options, "sourceSha256": "0" * 64}):
            with self.subTest(options=bad), self.assertRaises(ValueError):
                verify_map_options(bad, installed)
        with self.assertRaises(ValueError):
            transformed_map(source + b"poison", options, ["a.tfm", "b.tfm"], ["a.tfm"])
        with self.assertRaises(ValueError):
            transformed_map(source, options, ["b.tfm"], ["a.tfm"])

    def generated_map_fixture(self):
        root = self.directory
        for directory in ("config/xetex", "closure", "build/cjk", "build/xetex/map-sources",
                          "build/xetex/texmf-view/" + str(Path(MAP_PATH).parent),
                          "build/xetex/texmf-view/fonts/tfm"):
            (root / directory).mkdir(parents=True, exist_ok=True)
        source = b"a PS\nb PS\n"
        options = {"path": MAP_PATH, "transform": MAP_TRANSFORM, "sourceSha256": digest(source)}
        (root / "config/xetex/map-options.json").write_text(json.dumps(options))
        (root / "config/xetex/installed-state.json").write_text(json.dumps(
            {MAP_PATH: {"sha256": digest(source), "transform": MAP_TRANSFORM}}))
        (root / "build/xetex/map-sources/pdftex.map").write_bytes(source)
        (root / "closure/xetex-closure-list.txt").write_text("fonts/tfm/a.tfm\n")
        (root / "build/xetex/texmf-view/fonts/tfm/a.tfm").write_bytes(b"a")
        (root / "build/xetex/texmf-view" / MAP_PATH).write_bytes(source)
        (root / "build/cjk/map-report.json").write_bytes(b"retained evidence\n")
        return root, {"a.tfm": b"a"}

    def test_apply_generated_map_preserves_report_bytes(self):
        root, core = self.generated_map_fixture()
        apply_generated_map(root, core)
        self.assertEqual((root / "build/xetex/texmf-view" / MAP_PATH).read_bytes(), b"a PS\n")
        self.assertEqual((root / "build/cjk/map-report.json").read_bytes(), b"retained evidence\n")
        with self.assertRaises((ValueError, json.JSONDecodeError)):
            verify_generated_map(root, core)

    def test_apply_generated_map_refuses_changed_frozen_source(self):
        root, core = self.generated_map_fixture()
        (root / "build/xetex/map-sources/pdftex.map").write_bytes(b"changed source\n")
        with self.assertRaisesRegex(ValueError, "source SHA"):
            apply_generated_map(root, core)
        self.assertEqual((root / "build/xetex/texmf-view" / MAP_PATH).read_bytes(), b"a PS\nb PS\n")
        self.assertEqual((root / "build/cjk/map-report.json").read_bytes(), b"retained evidence\n")

    def test_generated_map_rejects_bad_output_and_record(self):
        root = self.directory
        for directory in ("config/xetex", "closure", "build/cjk", "build/xetex/map-sources",
                          "build/xetex/texmf-view/" + str(Path(MAP_PATH).parent)):
            (root / directory).mkdir(parents=True, exist_ok=True)
        source = b"a PS\nb PS\n"
        options = {"path": MAP_PATH, "transform": MAP_TRANSFORM, "sourceSha256": digest(source)}
        (root / "config/xetex/map-options.json").write_text(json.dumps(options))
        (root / "config/xetex/installed-state.json").write_text(json.dumps(
            {MAP_PATH: {"sha256": digest(source), "transform": MAP_TRANSFORM}}))
        (root / "closure/xetex-closure-list.txt").write_text("tex/a.sty\n")
        (root / "build/xetex/map-sources/pdftex.map").write_bytes(source)
        output, report = map_generation(root, {"a.tfm": b"metric"})
        target = root / "build/xetex/texmf-view" / MAP_PATH
        record = root / "build/cjk/map-report.json"
        target.write_bytes(output)
        record.write_text(json.dumps(report))
        verify_generated_map(root, {"a.tfm": b"metric"})
        target.write_bytes(b"a WRONG\n")
        with self.assertRaises(ValueError):
            verify_generated_map(root, {"a.tfm": b"metric"})
        target.write_bytes(output)
        record.write_text(json.dumps({**report, "tfmNames": ["b.tfm"]}))
        with self.assertRaises(ValueError):
            verify_generated_map(root, {"a.tfm": b"metric"})

    def case_fixture(self):
        sources = {"tests/corpus/a.tex": b"a", "tests/spike-corpus/b.tex": b"b"}
        cjk = {n: {"id": n, "sourceSha256": digest(n.encode()), "documentSha256": digest(n.encode())}
               for n in ("cjk-a", "cjk-b")}
        inventory = {"schemaVersion": 1, "cjkCases": list(cjk.values()), "coreCases": [
            {"id": "core-" + Path(path).stem, "path": path, "sourceSha256": digest(source),
             "documentSha256": digest(source),
             "wrapper": {"kind": "preserve-class-and-body", "documentDeclaration": "\\documentclass{standalone}", "packages": []},
             "basis": "Frozen complete TeX Live comparison", "expect": {"status": "ok", "pages": 1, "fontFaces": [], "svgSize": {"width": 1, "height": 1}}}
            for path, source in sources.items()]}
        inventory["originalCoreCases"] = [
            {"id": c["id"], "path": c["path"], "sourceSha256": c["sourceSha256"],
             "currentSourceSha256": c["sourceSha256"]} for c in inventory["coreCases"]]
        return inventory, sources, cjk

    def test_case_inventory_and_source_boundaries(self):
        inventory, sources, cjk = self.case_fixture()
        verify_case_inventory(inventory, sources, cjk, (2, 2))
        for mutation in ("missing", "extra", "duplicate", "unknown", "sha", "cjk-sha",
                         "original-missing", "original-duplicate", "original-sha", "unregistered-change", "package"):
            bad = copy.deepcopy(inventory)
            if mutation == "missing": bad["coreCases"].pop()
            if mutation == "extra": bad["coreCases"].append(copy.deepcopy(bad["coreCases"][0]))
            if mutation == "duplicate": bad["coreCases"][1] = bad["coreCases"][0]
            if mutation == "unknown": bad["coreCases"][0]["path"] = "tests/corpus/unknown.tex"
            if mutation == "sha": bad["coreCases"][0]["sourceSha256"] = "0" * 64
            if mutation == "cjk-sha": bad["cjkCases"][0]["documentSha256"] = "0" * 64
            if mutation == "original-missing": bad["originalCoreCases"].pop()
            if mutation == "original-duplicate": bad["originalCoreCases"][1] = bad["originalCoreCases"][0]
            if mutation == "original-sha": bad["originalCoreCases"][0]["currentSourceSha256"] = "0" * 64
            if mutation == "unregistered-change": bad["originalCoreCases"][0]["sourceSha256"] = "0" * 64
            if mutation == "package": bad["coreCases"][0]["wrapper"]["packages"] = ["lmodern"]
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                verify_case_inventory(bad, sources, cjk, (2, 2))

    def test_case_evidence_cannot_be_empty(self):
        inventory, sources, cjk = self.case_fixture()
        for expect in ({"status": "unknown"}, {"status": "tex-error"},
                       {"status": "ok", "pages": 1, "fontFaces": [], "limitations": [{"reason": ""}]},
                       {"status": "ok", "pages": 1, "fontFaces": [], "warnings": [{"pattern": ".*", "reason": ""}]}):
            bad = copy.deepcopy(inventory)
            bad["coreCases"][0]["expect"] = expect
            with self.subTest(expect=expect), self.assertRaises(ValueError):
                verify_case_inventory(bad, sources, cjk, (2, 2))

    def test_main_non_success_cases_are_not_promoted(self):
        main = json.loads((ROOT / "tests/corpus/expectations.json").read_text())["cases"]
        inventory = json.loads((ROOT / "tests/xetex/core-expectations.json").read_text())
        expected = {entry["id"]: entry["expect"] for entry in inventory["coreCases"]}
        for name, entry in main.items():
            if entry["expect"] == "success":
                continue
            with self.subTest(case=name, classification=entry["expect"]):
                self.assertNotEqual(expected["core-" + name]["status"], "ok",
                                    "An unsupported or limited main case cannot become a XeTeX success")

    def test_main_non_success_promotion_is_rejected_by_the_gate(self):
        main = json.loads((ROOT / "tests/corpus/expectations.json").read_text())["cases"]
        inventory = json.loads((ROOT / "tests/xetex/core-expectations.json").read_text())
        verify_main_expectations(inventory, main)
        for name, entry in main.items():
            if entry["expect"] == "success":
                continue
            bad = copy.deepcopy(inventory)
            next(c for c in bad["coreCases"] if c["id"] == "core-" + name)["expect"]["status"] = "ok"
            with self.subTest(case=name), self.assertRaises(ValueError):
                verify_main_expectations(bad, main)
        bad = copy.deepcopy(inventory)
        bad["runtimeExcludedPaths"].pop()
        with self.assertRaises(ValueError):
            verify_main_expectations(bad, main)
        for change in ("missing", "mode", "reason"):
            bad = copy.deepcopy(inventory)
            entry = next(c for c in bad["coreCases"] if c["id"] == "core-53-cancel")
            if change == "missing": entry.pop("nativeReference")
            if change == "mode": entry["nativeReference"]["mode"] = "same-source"
            if change == "reason": entry["nativeReference"]["reason"] = ""
            with self.subTest(reference=change), self.assertRaises(ValueError):
                verify_main_expectations(bad, main)

    def test_failed_case_files_do_not_extend_runtime_closure(self):
        script = r"""import assert from 'node:assert/strict';
import {recordedRuntimePaths} from './scripts/derive-xetex-closure.mjs';
const opened=paths=>({xetex:paths,xdvipdfmx:[]});
const prefix='/texlive/texmf-dist/';
const expected=[{id:'success',expect:{status:'ok'}},{id:'negative',expect:{status:'tex-error'}},
 {id:'limited',expect:{status:'limitation',limitations:[{reason:'Reference remains unresolved'}]}}];
const records=[{id:'success',passed:true,result:{status:'ok',opened:opened([prefix+'tex/supported.sty'])}},
 {id:'negative',passed:true,result:{status:'tex-error',opened:opened([prefix+'tex/latex/cancel/cancel.sty',
 prefix+'fonts/tfm/public/latex-fonts/line10.tfm'])}},
 {id:'limited',passed:true,result:{status:'ok',opened:opened([prefix+'tex/limited.sty'])}}];
assert.deepEqual([...recordedRuntimePaths(records,expected)],['tex/supported.sty','tex/limited.sty']);
assert.throws(()=>recordedRuntimePaths(records.slice(1),expected));
const poisoned=structuredClone(records);
poisoned[0].result.opened.xetex.push(prefix+'tex/latex/cancel/cancel.sty');
assert.throws(()=>recordedRuntimePaths(poisoned,expected));
"""
        result = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_default_monospace_bold_is_an_independent_static_dependency(self):
        script = r"""import assert from 'node:assert/strict';
import {defaultMonospaceFontDependencies, recordedRuntimePaths}
  from './scripts/derive-xetex-closure.mjs';
const declaration = String.raw`\DeclareFontShape{TU}{lmtt}{b}{n}
  {<-> \UnicodeFontFile{lmmonolt10-bold}{}}{}`;
const unused = String.raw`\DeclareFontShape{TU}{lmr}{b}{n}
  {<-> \UnicodeFontFile{lmroman6-bold}{}}{}`;
const source = '% '+declaration.replaceAll('\n','\n% ')+'\n'+unused+'\n'+declaration;
assert.deepEqual(defaultMonospaceFontDependencies(source), ['lmmonolt10-bold.otf']);
for (const bad of ['', unused, declaration+'\n'+declaration,
  declaration.replace('lmmonolt10-bold', '../outside')])
  assert.throws(()=>defaultMonospaceFontDependencies(bad));
const path='fonts/opentype/public/lm/lmmonolt10-bold.otf';
const expected=[{id:'negative',expect:{status:'tex-error'}}];
const records=[{id:'negative',passed:true,result:{status:'tex-error',
  opened:{xetex:['/texlive/texmf-dist/'+path],xdvipdfmx:[]}}}];
const paths=recordedRuntimePaths(records,expected);
assert.equal(paths.size,0, 'Failed-case accesses must remain excluded');
for (const name of defaultMonospaceFontDependencies(source))
  paths.add('fonts/opentype/public/lm/'+name);
assert.deepEqual([...paths],[path]);
"""
        result = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_dumped_monospace_declaration_is_not_a_runtime_root(self):
        paths = (ROOT / "closure/xetex-closure-list.txt").read_text().splitlines()
        self.assertNotIn("tex/latex/base/tulmtt.fd", paths,
                         "The dumped declaration supplies provenance, not an extra runtime file")

    def test_core_worker_warning_prefixes_keep_exact_patterns(self):
        script = r"""import assert from 'node:assert/strict';
import {validateCoreEvidence} from './tests/xetex/matrix.mjs';
const c={id:'core-warning-control',expect:{status:'tex-error',
warnings:[{pattern:'^warning: frozen setting$',reason:'Frozen configuration notice'},
{pattern:'^xdvipdfmx:warning: retained color$',reason:'Frozen conversion notice'}]}};
for (const log of ['warning: frozen setting', 'xetex: warning: frozen setting',
                  'xdvipdfmx:warning: retained color', 'xdvipdfmx: xdvipdfmx:warning: retained color'])
  validateCoreEvidence(c,{status:'tex-error',log});
for (const log of ['xetex: warning: unknown setting', 'other: warning: frozen setting',
                  'xetex: xetex: warning: frozen setting', 'xdvipdfmx: xdvipdfmx:warning: unknown color'])
  assert.throws(()=>validateCoreEvidence(c,{status:'tex-error',log}));
assert.throws(()=>validateCoreEvidence({...c,expect:{...c.expect,warnings:[]}},
  {status:'tex-error',log:'xetex: warning: frozen setting'}));
"""
        result = subprocess.run(["node", "--input-type=module", "-e", script],
                                cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_graphdrawing_worker_retains_the_shared_missing_library_error(self):
        script = r"""import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {coreExpectationForEngine,validateCoreEvidence,validateMainExpectations} from './tests/xetex/matrix.mjs';
const inventory=JSON.parse(readFileSync('tests/xetex/core-expectations.json'));
const main=JSON.parse(readFileSync('tests/corpus/expectations.json')).cases;
const c=inventory.coreCases.find(c=>c.id==='core-61-unsupported-graphdrawing');
const worker=coreExpectationForEngine(c,'worker');
assert.equal(worker.status,'tex-error');
assert.equal(worker.firstErrorPattern,main['61-unsupported-graphdrawing'].logPattern);
assert.ok(c.expect.workerFirstErrorReason);
assert.equal(coreExpectationForEngine(c,'session').firstError,c.expect.firstError);
assert.notEqual(worker.firstError,c.expect.firstError);
validateMainExpectations(inventory,main);
validateCoreEvidence(c,{status:'tex-error',log:'! '+worker.firstError},null,null,'worker');
validateCoreEvidence(c,{status:'tex-error',log:'! '+c.expect.firstError},null,null,'session');
assert.throws(()=>validateCoreEvidence(c,{status:'tex-error',log:'! Missing unrelated file.'},null,null,'worker'));
assert.throws(()=>validateCoreEvidence(c,{status:'ok',log:''},null,null,'worker'));
for (const change of [{workerFirstErrorReason:''},{workerFirstErrorPattern:'.*'},{status:'ok'}]) {
  const bad=structuredClone(inventory);
  Object.assign(bad.coreCases.find(c=>c.id==='core-61-unsupported-graphdrawing').expect,change);
  assert.throws(()=>validateMainExpectations(bad,main));
}
const missing=structuredClone(inventory);
const missingExpect=missing.coreCases.find(c=>c.id==='core-61-unsupported-graphdrawing').expect;
for (const key of ['workerFirstError','workerFirstErrorPattern','workerFirstErrorReason']) delete missingExpect[key];
assert.throws(()=>validateMainExpectations(missing,main));
assert.throws(()=>coreExpectationForEngine({...c,expect:missingExpect},'worker'));
"""
        result = subprocess.run(["node", "--input-type=module", "-e", script],
                                cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_core_output_evidence_rejects_drift(self):
        script = r"""import assert from 'node:assert/strict';
import {validateCoreEvidence} from './tests/xetex/matrix.mjs';
const c={id:'core-control',expect:{status:'ok',pages:1,fontFaces:['LMRoman10-Regular'],svgSize:{width:10,height:20},
warnings:[{pattern:'^LaTeX Warning: retained control$',reason:'Frozen control notice'}],
limitations:[{logPattern:'control-marker',reason:'Retained source marker'}]}};
const result={status:'ok',log:'control-marker\nLaTeX Warning: retained control',dvipdfmxStderr:''};
const pdf={pages:1,faces:['LMRoman10-Regular']};
const svg={svg:'<svg width="10pt" height="20pt"><path/></svg>'};
validateCoreEvidence(c,result,pdf,svg);
validateCoreEvidence(c,result,pdf,{svg:'<svg width="10" height="20"><path/></svg>'});
validateCoreEvidence({...c,expect:{...c.expect,status:'limitation'}},result,pdf,svg);
assert.throws(()=>validateCoreEvidence({...c,expect:{...c.expect,status:'limitation',limitations:[]}},result,pdf,svg));
for(const [output,inspection,vector] of [
 [{...result,status:'tex-error'},pdf,svg],
 [{...result,log:'LaTeX Warning: retained control'},pdf,svg],
 [{...result,dvipdfmxStderr:'xdvipdfmx:warning: unexpected'},pdf,svg],
 [result,{...pdf,pages:2},svg],
 [result,{...pdf,faces:['CMR10']},svg],
 [result,pdf,{svg:'<svg width="0pt" height="20pt"/>'}],
]) assert.throws(()=>validateCoreEvidence(c,output,inspection,vector));
const fail={id:'core-negative',expect:{status:'tex-error',firstError:'Package tikz Error: LuaTeX required'}};
validateCoreEvidence(fail,{status:'tex-error',log:'! Package tikz Error: LuaTeX required.'});
assert.throws(()=>validateCoreEvidence(fail,{status:'tex-error',log:'! Missing runtime file.'}));
assert.throws(()=>validateCoreEvidence({id:'core-empty',expect:{status:'no-output'}},{status:'no-output',log:''}));
"""
        result = subprocess.run(["node", "--input-type=module", "-e", script],
                                cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


class XetexFormatTests(unittest.TestCase):
    def check_format(self, *, copies=1, preloads=(), extra_source=b"", supplied=("latex.ltx",)):
        redirect = (ROOT / "closure/fmt-font-redirect.tex").read_bytes()
        kernel = b"% frozen kernel fixture\n\\dump\n"
        source = kernel.replace(b"\\dump", (redirect + b"\n") * copies + extra_source + b"\\dump")
        inline = {"path": "closure/fmt-font-redirect.tex", "bytes": len(redirect), "sha256": digest(redirect)}
        meta = {"mode": "font-redirect-only", "preloads": list(preloads), "inlined": [inline] * copies,
                "filesServedList": list(supplied), "kernelSha256": digest(kernel), "sourceSha256": digest(source)}
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            for name, data in (("meta.json", json.dumps(meta).encode()), ("source.ltx", source), ("kernel.ltx", kernel)):
                (directory / name).write_bytes(data)
            code = f"""import {{checkXetexFormat}} from {json.dumps((ROOT / 'scripts/check-fmt-preload.mjs').as_uri())};
import {{readFileSync}} from 'node:fs';
try {{ checkXetexFormat(JSON.parse(readFileSync(process.argv[1])), readFileSync(process.argv[2]), readFileSync(process.argv[3])); }}
catch (error) {{ console.error('xetex-preload: '+error.message); process.exitCode=1; }}"""
            return subprocess.run(["node", "--input-type=module", "-e", code,
                                   str(directory / "meta.json"), str(directory / "source.ltx"), str(directory / "kernel.ltx")],
                                  capture_output=True, text=True)

    def test_font_redirect_only_accepts_exact_source(self):
        result = self.check_format()
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_missing_or_duplicate_redirect_fails(self):
        for copies in (0, 2):
            with self.subTest(copies=copies):
                result = self.check_format(copies=copies)
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertIn("xetex-preload:", result.stderr)

    def test_package_preload_fails(self):
        result = self.check_format(preloads=("pkg:tikz",))
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("xetex-preload:", result.stderr)

    def test_library_preload_fails(self):
        result = self.check_format(preloads=("lib:arrows.meta",))
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("xetex-preload:", result.stderr)

    def test_undeclared_source_preloads_fail(self):
        for extra in (b"\\RequirePackage{tikz}\n", b"\\usetikzlibrary{arrows.meta}\n"):
            with self.subTest(extra=extra):
                result = self.check_format(extra_source=extra)
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertIn("xetex-preload:", result.stderr)

    def test_supplied_packages_and_libraries_fail(self):
        for supplied in (("latex.ltx", "tikz.sty"), ("latex.ltx", "tikzlibraryarrows.meta.code.tex")):
            with self.subTest(supplied=supplied):
                result = self.check_format(supplied=supplied)
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertIn("xetex-preload:", result.stderr)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify-engine-v2", action="store_true")
    parser.add_argument("--core-members", action="store_true")
    parser.add_argument("--verify-core-mapping", action="store_true")
    parser.add_argument("--generate-map", action="store_true")
    parser.add_argument("--apply-generated-map", action="store_true")
    parser.add_argument("--write-map-report", action="store_true")
    parser.add_argument("--verify-generated-map", action="store_true")
    parser.add_argument("--verify-case-inventory", action="store_true")
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args()
    if args.write_map_report and not args.apply_generated_map:
        parser.error("--write-map-report requires --apply-generated-map")
    if args.verify_case_inventory:
        verify_case_inputs(args.root)
        return
    lock = json.loads((args.root / "toolchain.lock.json").read_text())
    directory = args.root / "src/engine-v2"
    verify_assets(lock, directory)
    if args.core_members or args.verify_core_mapping or args.generate_map or args.apply_generated_map or args.verify_generated_map:
        core = core_members((directory / "texfiles.tar.gz").read_bytes())
        if args.core_members:
            print(json.dumps([{"name": n, "bytes": base64.b64encode(data).decode()}
                              for n, data in sorted(core.items())]))
        elif args.generate_map:
            output, report = map_generation(args.root, core, json.load(sys.stdin))
            (args.root / "build/xetex/texmf-view" / MAP_PATH).write_bytes(output)
            (args.root / "build/cjk/map-report.json").write_text(json.dumps(report, indent=2) + "\n")
            print(f"PASS generated font map: {report['records']} records, {len(output)} bytes, {digest(output)}")
        elif args.apply_generated_map:
            report = apply_generated_map(args.root, core, write_report=args.write_map_report)
            print(f"PASS applied font map: {report['records']} records, {report['outputBytes']} bytes")
        elif args.verify_generated_map:
            report = verify_generated_map(args.root, core)
            print(f"PASS verified font map: {report['records']} records, {report['outputBytes']} bytes")
        else:
            mapping = json.load(sys.stdin)
            installed = json.loads((args.root / "config/xetex/installed-state.json").read_text())
            verify_mapping(core, mapping, args.root / "build/xetex/texmf-view", installed)
            print(f"PASS core mapping: {len(core)} exact names and paths")


if __name__ == "__main__":
    if len(sys.argv) == 1:
        unittest.main()
    else:
        main()
