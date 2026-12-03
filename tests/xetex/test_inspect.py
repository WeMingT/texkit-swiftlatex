"""Check font identity normalization and extraction from a real PDF."""

import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest

from pypdf.generic import DictionaryObject, NameObject


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
module_spec = importlib.util.spec_from_file_location("texkit_pdf_inspect", HERE / "inspect.py")
inspector = importlib.util.module_from_spec(module_spec)
module_spec.loader.exec_module(inspector)


def resource(subtype, encoding, name):
    font = DictionaryObject({NameObject("/Subtype"): NameObject(subtype),
                             NameObject("/BaseFont"): NameObject(name)})
    if encoding:
        font[NameObject("/Encoding")] = NameObject(encoding)
    return font


class InspectTests(unittest.TestCase):
    def test_identity_horizontal_regular(self):
        font = resource("/Type0", "/Identity-H", "/ABCDEF+NotoSansCJKsc-Regular-Identity-H")
        self.assertEqual(inspector.font_face(font), "NotoSansCJKsc-Regular")

    def test_identity_vertical_bold(self):
        font = resource("/Type0", "/Identity-V", "/GHIJKL+NotoSansCJKjp-Bold-Identity-V")
        self.assertEqual(inspector.font_face(font), "NotoSansCJKjp-Bold")

    def test_non_identity_suffix_is_kept(self):
        self.assertEqual(inspector.font_face(resource("/Type1", None, "/Custom-Identity-H")),
                         "Custom-Identity-H")
        self.assertEqual(inspector.font_face(resource("/Type0", "/Identity-V", "/MNOPQR+Custom-Identity-H")),
                         "Custom-Identity-H")

    def test_only_valid_subset_prefix_is_removed(self):
        self.assertEqual(inspector.font_face(resource("/Type1", None, "/ABC+Custom-Bold")),
                         "ABC+Custom-Bold")
        self.assertEqual(inspector.font_face(resource("/Type1", None, "/abcdef+Custom-Regular")),
                         "abcdef+Custom-Regular")

    def test_extract_real_latin_pdf(self):
        path = ROOT / "build/xetex/smoke-out/latin-smoke/main.pdf"
        result = inspector.inspect_pdf(path)
        self.assertIn("Hello", result["text"])
        self.assertEqual(result["pages"], 1)
        self.assertTrue(any("Hello" in r["text"] for r in result["runs"]))
        self.assertTrue(all(r["face"] in result["faces"] for r in result["runs"] if r["text"].strip()))

    def test_cli_extraction(self):
        result = subprocess.run([sys.executable, str(HERE / "inspect.py"),
                                 str(ROOT / "build/xetex/smoke-out/latin-smoke/main.pdf")],
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Hello", json.loads(result.stdout)["text"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
