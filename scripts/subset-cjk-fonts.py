#!/usr/bin/env python3
"""Generate reproducible Noto language fonts from the pinned Unihan data."""

import gzip
import hashlib
from importlib.metadata import version
import io
import json
from pathlib import Path
import re
import tarfile
from zipfile import ZipFile

from fontTools import subset
from fontTools.ttLib import TTFont


ROOT = Path(__file__).resolve().parent.parent
LANGUAGES = {
    "zh-Hans": ("sc", ("kGB0", "kTGH")),
    "zh-Hant": ("tc", ("kBigFive",)),
    "ja": ("jp", ("kJis0", "kJoyoKanji", "kJinmeiyoKanji")),
    "ko": ("kr", ("kKSC0",)),
}
COMMON_RANGES = ((0, 0xFF), (0x2000, 0x206F), (0x3000, 0x303F), (0xFF00, 0xFFEF))
KANA_RANGES = (
    (0x3040, 0x30FF), (0x31F0, 0x31FF), (0x1AFF0, 0x1AFFF),
    (0x1B000, 0x1B0FF), (0x1B100, 0x1B12F), (0x1B130, 0x1B16F),
)
HANGUL_RANGES = (
    (0xAC00, 0xD7A3), (0x3130, 0x318F), (0x1100, 0x11FF),
    (0xA960, 0xA97F), (0xD7B0, 0xD7FF),
)


def checked_bytes(path, expected):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"input checksum mismatch: {path.name}")
    return data


def unihan_properties(path):
    properties = {p: set() for _, props in LANGUAGES.values() for p in props}
    with ZipFile(path) as archive:
        for name in sorted(archive.namelist()):
            if not name.endswith(".txt"):
                continue
            for line in archive.read(name).decode("utf8").splitlines():
                if not line.startswith("U+"):
                    continue
                point, property_name, _ = line.split("\t", 2)
                if property_name in properties:
                    properties[property_name].add(int(point[2:], 16))
    for name, points in properties.items():
        if not points:
            raise ValueError(f"missing Unihan property: {name}")
    return properties


def reserved_names(license_bytes, copyright_records):
    # OFL's definition is not a declaration; names are reserved in the header
    # or after an actual font copyright statement.
    header = license_bytes.decode("utf8").split("SIL OPEN FONT LICENSE", 1)[0]
    names = set()
    for text in [header, *copyright_records]:
        if not re.search(r"Reserved Font Name", text, re.I):
            continue
        found = re.findall(r"Reserved Font Names?\s*:?\s*['\"]([^'\"]+)['\"]", text, re.I)
        if not found:
            raise ValueError("unrecognized Reserved Font Name declaration")
        names.update(found)
    return sorted(names)


def pack_language(language, directory, license_path, output):
    code = LANGUAGES[language][0]
    files = {"LICENSE": license_path,
             **{f"NotoSansCJK{code}-{weight}.otf": directory / f"NotoSansCJK{code}-{weight}.otf"
                for weight in ("Regular", "Bold")}}
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("wb") as stream:
        with gzip.GzipFile(filename="", fileobj=stream, mode="wb", mtime=0, compresslevel=9) as compressed:
            with tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as archive:
                for name, path in sorted(files.items()):
                    data = path.read_bytes()
                    member = tarfile.TarInfo(name)
                    member.size = len(data)
                    member.mode, member.mtime = 0o644, 0
                    member.uid, member.gid = 0, 0
                    member.uname, member.gname = "", ""
                    archive.addfile(member, io.BytesIO(data))
    return output.read_bytes()


def main():
    lock = json.loads((ROOT / "toolchain.lock.json").read_text())
    if version("fonttools") != lock["fonttoolsVersion"]:
        raise ValueError("fonttools version does not match toolchain.lock.json")
    unihan = ROOT / "src/unihan/Unihan.zip"
    checked_bytes(unihan, lock["unihanZipSha256"])
    properties = unihan_properties(unihan)
    output = ROOT / "build/xetex/fonts"
    output.mkdir(parents=True, exist_ok=True)
    manifest = {"fonttoolsVersion": lock["fonttoolsVersion"],
                "unihanVersion": lock["unihanVersion"],
                "propertyCounts": {p: len(points) for p, points in properties.items()},
                "files": {}}
    pins = {Path(p).name: digest for p, digest in lock["notoCjkFiles"].items()}
    license_path = ROOT / "src/noto-cjk/LICENSE"
    license_bytes = checked_bytes(license_path, lock["notoCjkLicenseSha256"])
    copyright_records = []
    for name, digest in pins.items():
        checked_bytes(ROOT / "src/noto-cjk" / name, digest)
        with TTFont(ROOT / "src/noto-cjk" / name) as font:
            copyright_records.extend(record.toUnicode() for record in font["name"].names if record.nameID == 0)
    reserved = reserved_names(license_bytes, copyright_records)
    manifest["reservedFontNames"] = reserved
    print(f"PASS Reserved Font Name declarations: {reserved}", flush=True)
    for language, (code, property_names) in LANGUAGES.items():
        points = set().union(*(properties[p] for p in property_names))
        ranges = COMMON_RANGES + (KANA_RANGES if language == "ja" else ()) \
            + (HANGUL_RANGES if language == "ko" else ())
        for start, end in ranges:
            points.update(range(start, end + 1))
        for weight in ("Regular", "Bold"):
            name = f"NotoSansCJK{code}-{weight}.otf"
            source = ROOT / "src/noto-cjk" / name
            checked_bytes(source, pins[name])
            path = output / language / name
            path.parent.mkdir(parents=True, exist_ok=True)
            with TTFont(source, recalcTimestamp=False) as font:
                options = subset.Options()
                options.hinting = False
                options.layout_features = ["*"]
                options.name_IDs = ["*"]
                options.name_languages = ["*"]
                options.name_legacy = True
                subsetter = subset.Subsetter(options=options)
                subsetter.populate(unicodes=points & set(font.getBestCmap()))
                subsetter.subset(font)
                for record in font["name"].names:
                    if record.nameID in (1, 4, 6, 16) and any(
                            name.casefold() in record.toUnicode().casefold() for name in reserved):
                        raise ValueError(f"subset retains a Reserved Font Name: {path.name}")
                font.save(path)
                data = path.read_bytes()
                entry = {"codepoints": len(font.getBestCmap()), "bytes": len(data),
                         "sha256": hashlib.sha256(data).hexdigest(),
                         "names": {str(i): font["name"].getDebugName(i) for i in (1, 2, 4, 6)}}
                manifest["files"][f"{language}/{name}"] = entry
                print(f"PASS {language}/{name}: {entry['codepoints']} codepoints; {len(data)} bytes", flush=True)
        archive = ROOT / "build/cjk" / f"fonts-{language.lower()}.tar.gz"
        data = pack_language(language, output / language, license_path, archive)
        if len(data) > 16777216:
            raise ValueError(f"font archive exceeds its byte budget: {archive.name}: {len(data)}")
        print(f"PASS {archive.name}: {len(data)} bytes; sha256={hashlib.sha256(data).hexdigest()}", flush=True)
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
