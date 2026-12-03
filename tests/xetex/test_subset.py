"""Check the generated language fonts against the pinned source data."""

import hashlib
import importlib.util
import json
from pathlib import Path
import re
import tarfile
import tempfile
import unittest
from zipfile import ZipFile

from fontTools.ttLib import TTFont


ROOT = Path(__file__).resolve().parents[2]
LANGUAGES = {
    "zh-Hans": ("sc", "SC", ("kGB0", "kTGH")),
    "zh-Hant": ("tc", "TC", ("kBigFive",)),
    "ja": ("jp", "JP", ("kJis0", "kJoyoKanji", "kJinmeiyoKanji")),
    "ko": ("kr", "KR", ("kKSC0",)),
}
COMMON = set(range(0x100)) | set(range(0x2000, 0x2070)) \
    | set(range(0x3000, 0x3040)) | set(range(0xFF00, 0xFFF0))
# The Unicode 15.0 kana blocks, including supplementary and small kana.
KANA = set().union(*(range(a, b + 1) for a, b in (
    (0x3040, 0x30FF), (0x31F0, 0x31FF), (0x1AFF0, 0x1AFFF),
    (0x1B000, 0x1B0FF), (0x1B100, 0x1B12F), (0x1B130, 0x1B16F),
)))
HANGUL = set().union(*(range(a, b + 1) for a, b in (
    (0xAC00, 0xD7A3), (0x3130, 0x318F), (0x1100, 0x11FF),
    (0xA960, 0xA97F), (0xD7B0, 0xD7FF),
)))


def source_names(font):
    return {str(i): font["name"].getDebugName(i) for i in (1, 2, 4, 6)}


class SubsetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with ZipFile(ROOT / "src/unihan/Unihan.zip") as archive:
            text = "\n".join(archive.read(n).decode("utf8")
                             for n in archive.namelist() if n.endswith(".txt"))
        cls.properties = {
            p: {int(cp, 16) for cp in re.findall(
                r"^U\+([0-9A-F]+)\t" + re.escape(p) + r"\t", text, re.M)}
            for _, _, props in LANGUAGES.values() for p in props
        }
        for p, points in cls.properties.items():
            assert points, f"missing Unihan property: {p}"

    def check_language(self, language):
        code, region, properties = LANGUAGES[language]
        required = COMMON | set().union(*(self.properties[p] for p in properties))
        if language == "ja":
            required |= KANA
        if language == "ko":
            required |= HANGUL
        manifest_path = ROOT / "build/xetex/fonts/manifest.json"
        self.assertTrue(manifest_path.is_file(), "font manifest not generated")
        manifest = json.loads(manifest_path.read_text())
        for weight in ("Regular", "Bold"):
            with self.subTest(language=language, weight=weight):
                name = f"NotoSansCJK{code}-{weight}.otf"
                path = ROOT / "build/xetex/fonts" / language / name
                self.assertTrue(path.is_file(), f"subset not generated: {name}")
                with TTFont(ROOT / "src/noto-cjk" / name) as source, TTFont(path) as font:
                    points = set(font.getBestCmap())
                    self.assertEqual(points, required & set(source.getBestCmap()))
                    self.assertEqual(font["name"].getDebugName(1), f"Noto Sans CJK {region}")
                    self.assertEqual(source_names(font), source_names(source))
                    stems = (f"Noto Sans CJK {region}", f"NotoSansCJK{code}")
                    for identity in (name, *(source_names(font)[str(i)] for i in (1, 4, 6))):
                        self.assertTrue(any(s in identity for s in stems), identity)
                    entry = manifest["files"][f"{language}/{name}"]
                    self.assertEqual(entry["names"], source_names(font))
                    self.assertEqual(entry["codepoints"], len(points))
                    data = path.read_bytes()
                    self.assertEqual(entry["bytes"], len(data))
                    self.assertEqual(entry["sha256"], hashlib.sha256(data).hexdigest())
                    if language == "zh-Hans":
                        self.assertNotIn(0x20000, points)
                    if language == "ja":
                        self.assertNotIn(0xAC00, points)
                    if language == "ko":
                        self.assertTrue(set(range(0xAC00, 0xD7A4)) <= points)
                        self.assertIn(0xB620, points)

    def test_simplified_chinese(self):
        self.check_language("zh-Hans")

    def test_traditional_chinese(self):
        self.check_language("zh-Hant")

    def test_japanese(self):
        self.check_language("ja")

    def test_korean(self):
        self.check_language("ko")

    def test_pack_members(self):
        for language, (code, _, _) in LANGUAGES.items():
            with self.subTest(language=language):
                path = ROOT / "build/cjk" / f"fonts-{language.lower()}.tar.gz"
                self.assertTrue(path.is_file(), "language archive not generated")
                license_bytes = (ROOT / "src/noto-cjk/LICENSE").read_bytes()
                data = path.read_bytes()
                self.assertEqual(data[4:8], b"\0" * 4, "gzip timestamp must be zero")
                self.assertEqual(data[3], 0, "gzip must not carry a filename")
                expected = ["LICENSE", f"NotoSansCJK{code}-Bold.otf", f"NotoSansCJK{code}-Regular.otf"]
                with tarfile.open(path) as archive:
                    members = archive.getmembers()
                    self.assertEqual([m.name for m in members], expected)
                    for member in members:
                        self.assertTrue(member.isfile())
                        self.assertEqual((member.uid, member.gid, member.uname, member.gname,
                                          member.mtime, member.mode), (0, 0, "", "", 0, 0o644))
                        original = license_bytes if member.name == "LICENSE" else (
                            ROOT / "build/xetex/fonts" / language / member.name).read_bytes()
                        self.assertEqual(archive.extractfile(member).read(), original)
                self.assertLessEqual(len(data), 16777216)

    def test_pack_deterministic(self):
        spec = importlib.util.spec_from_file_location("subset_cjk", ROOT / "scripts/subset-cjk-fonts.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        self.assertTrue(callable(getattr(module, "pack_language", None)), "language packer is missing")
        with tempfile.TemporaryDirectory() as directory:
            for language in LANGUAGES:
                outputs = [Path(directory) / f"{language}-{i}.tar.gz" for i in (1, 2)]
                for output in outputs:
                    module.pack_language(language, ROOT / "build/xetex/fonts" / language,
                                         ROOT / "src/noto-cjk/LICENSE", output)
                self.assertEqual(outputs[0].read_bytes(), outputs[1].read_bytes(), language)


if __name__ == "__main__":
    unittest.main(verbosity=2)
