#!/usr/bin/env python3
"""Extract text and exact PostScript font faces from a PDF."""

import json
from pathlib import Path
import re
import sys

# Other test scripts may import the standard library while this directory
# is first on their search path. Forward that import to the real module.
if __name__ == "inspect":
    from importlib.machinery import PathFinder
    from importlib.util import module_from_spec
    _paths = [p for p in sys.path if Path(p or ".").resolve() != Path(__file__).resolve().parent]
    _spec = PathFinder.find_spec("inspect", _paths)
    _module = module_from_spec(_spec)
    sys.modules["inspect"] = _module
    _spec.loader.exec_module(_module)
else:
    from pypdf import PdfReader


def font_face(font):
    name = re.sub(r"^[A-Z]{6}\+", "", str(font["/BaseFont"]).removeprefix("/"))
    encoding = str(font.get("/Encoding", ""))
    if font.get("/Subtype") == "/Type0" and encoding in ("/Identity-H", "/Identity-V"):
        name = name.removesuffix("-" + encoding[1:])
    return name


def inspect_pdf(path):
    reader = PdfReader(path)
    faces = set()
    runs = []
    texts = []
    for page in reader.pages:
        resources = page.get("/Resources")
        if resources:
            fonts = resources.get_object().get("/Font")
            if fonts:
                for font in fonts.get_object().values():
                    faces.add(font_face(font.get_object()))

        def visit(text, _cm, _tm, font, _size):
            if not text or font is None:
                return
            face = font_face(font)
            if runs and runs[-1]["face"] == face:
                runs[-1]["text"] += text
            else:
                runs.append({"text": text, "face": face})

        texts.append(page.extract_text(visitor_text=visit))
    return {"faces": sorted(faces), "runs": runs, "text": "\n".join(texts), "pages": len(reader.pages)}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: inspect.py <pdf>")
    print(json.dumps(inspect_pdf(sys.argv[1]), ensure_ascii=True))
