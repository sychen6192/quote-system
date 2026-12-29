"""Builds the PDF's second and third font (lib/pdf/fonts.ts) out of other Noto
fonts: the characters that Noto Sans TC lacks, and nothing else, as the whole
fonts take 40 MB. For another script, add its font below and run

    pip install fonttools && python3 scripts/pdf-fonts.py

Only scripts whose letters need no joining or reordering: the rules for that
are left out here, so Thai, Arabic or Hindi would come out wrong.
"""

import os
import subprocess
import tarfile
import tempfile
from pathlib import Path

os.environ.setdefault("SOURCE_DATE_EPOCH", "0")  # the same files on every run

from fontTools import subset
from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.ttLib.scaleUpem import scale_upem

FONTS = Path(__file__).resolve().parent.parent / "assets" / "fonts"
LICENSE = "This Font Software is licensed under the SIL Open Font License, Version 1.1."


def character_set(encoding, first, second):
    """The characters of a national standard, two bytes each."""
    pairs = (bytes((one, two)).decode(encoding, "ignore") for one in first for two in second)
    return {ord(char) for char in pairs if len(char) == 1}


GBK = character_set("gb18030", range(0x81, 0xFF), range(0x40, 0xFF))  # has "﨑" and "䶮" too
KOREAN = character_set("euc_kr", range(0xB0, 0xC9), range(0xA1, 0xFF))  # 2,350 syllables of 11,172

# npm package (@expo-google-fonts/…), and which characters to take from it.
SUPPLEMENT = [
    ("noto-sans-sc@0.4.4", lambda c: 0x4E00 <= c <= 0x9FFF or c in GBK),  # simplified Chinese, Japanese
    ("noto-sans-kr@0.4.4", lambda c: c in KOREAN),
    ("noto-sans@0.4.2", lambda c: not 0x0900 <= c <= 0x097F),  # all but Hindi
    ("noto-sans-thai@0.4.2", lambda c: c == ord("฿")),
]
SYMBOLS = [
    ("noto-sans-symbols-2@0.4.1", lambda c: True),
    ("noto-sans-symbols@0.4.1", lambda c: True),
    ("noto-emoji@0.4.8", lambda c: True),
]


def download(package, weight, folder):
    """The path of one weight ("400Regular") of a font on npm."""
    target = folder / package
    if not target.exists():
        target.mkdir()
        subprocess.run(["npm", "pack", "--silent", f"@expo-google-fonts/{package}"], cwd=target, check=True, stdout=subprocess.DEVNULL)
        with tarfile.open(next(target.glob("*.tgz"))) as archive:
            archive.extractall(target, filter="data")
    return next((target / "package" / weight).glob("*.ttf"))


def build(name, style, weight, sources, covered, folder):
    """Writes assets/fonts/<name>-<style>.ttf and returns `covered` with its characters."""
    parts, copyrights = [], []
    for package, wanted in sources:
        options = subset.Options(layout_features=[], hinting=False, notdef_outline=True)
        options.drop_tables += ["GSUB", "GPOS", "GDEF", "BASE", "STAT", "VORG", "vhea", "vmtx", "gasp"]
        font = subset.load_font(download(package, weight, folder), options)
        copyrights.append(font["name"].getDebugName(0))
        characters = {c for c in font.getBestCmap() if wanted(c)} - covered
        subsetter = subset.Subsetter(options)
        subsetter.populate(unicodes=characters)
        subsetter.subset(font)
        scale_upem(font, 1000)
        parts.append(folder / f"{package}-{weight}.ttf")
        font.save(parts[-1])
        covered = covered | characters

    font = Merger().merge(parts)
    # As high as the first font, or the lines with these characters would move.
    first = TTFont(FONTS / f"NotoSansTC-{style}.ttf")
    for table, fields in {
        "hhea": ["ascent", "descent", "lineGap"],
        "OS/2": ["sTypoAscender", "sTypoDescender", "sTypoLineGap", "usWinAscent", "usWinDescent"],
    }.items():
        for field in fields:
            setattr(font[table], field, getattr(first[table], field))
    font["name"].names = []
    names = {1: f"PDF {name}", 2: style, 4: f"PDF {name} {style}", 6: f"PDF{name}-{style}"}
    names |= {0: "\n".join(dict.fromkeys(copyrights)), 13: LICENSE, 14: "https://openfontlicense.org"}
    for name_id, text in names.items():
        font["name"].setName(text, name_id, 3, 1, 0x409)
    font.save(FONTS / f"{name}-{style}.ttf")
    return covered


with tempfile.TemporaryDirectory() as temporary:
    for style, weight in {"Bold": "700Bold", "Regular": "400Regular"}.items():
        covered = set(TTFont(FONTS / f"NotoSansTC-{style}.ttf").getBestCmap())
        covered = build("Supplement", style, weight, SUPPLEMENT, covered, Path(temporary))
    build("Symbols", "Regular", "400Regular", SYMBOLS, covered, Path(temporary))
