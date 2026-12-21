#!/usr/bin/env python3
"""Builds the two bundled display fonts of BYEOLPO from their OFL sources.

    python3 tools/subset-fonts.py --src /path/to/ttf-dir [--out assets/fonts] [--check]

Sources (SIL Open Font License 1.1, no Reserved Font Name):
    BlackHanSans-Regular.ttf   -> assets/fonts/black-han-sans.woff2   (font-family "Black Han Sans")
    DoHyeon-Regular.ttf        -> assets/fonts/do-hyeon.woff2         (font-family "Do Hyeon")
The matching *OFL.txt files next to the TTFs are copied to assets/fonts/OFL-*.txt.

What is kept: ASCII, the 2,350 Hangul syllables of KS X 1001 (plus every other syllable the source
font happens to contain), the 51 compatibility jamo, and a few symbols.
What is added: neither source font has U+00B7 (·), U+2026 (…) or U+2014 (—), which the UI needs,
so they are derived from the font's own period and hyphen (same weight, no fallback-font mismatch).

Needs: pip install fonttools brotli.   Output is deterministic (no timestamps).
"""

from __future__ import annotations

import argparse
import io
import os
import shutil
import sys

from fontTools import subset
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

# --------------------------------------------------------------------------------------------
# Tuning
# --------------------------------------------------------------------------------------------
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
DEFAULT_OUT = os.path.join(ROOT, "assets", "fonts")
BUDGET_BYTES = 600 * 1024  # GAME_PROMPT §4.2: fonts <= 0.6 MB in total

FONTS = [
    # (source file suffix, licence file hint, output name, CSS family)
    ("BlackHanSans-Regular.ttf", "blackhansans", "black-han-sans", "Black Han Sans"),
    ("DoHyeon-Regular.ttf", "dohyeon", "do-hyeon", "Do Hyeon"),
]

ASCII = [chr(c) for c in range(0x20, 0x7F)]
# KS X 1001 rows 16-40: the 2,350 precomposed syllables in everyday use.
KS_X_1001_HANGUL = [bytes([hi, lo]).decode("euc_kr") for hi in range(0xB0, 0xC9) for lo in range(0xA1, 0xFF)]
COMPAT_JAMO = [chr(c) for c in range(0x3131, 0x3164)]
REQUIRED_SYMBOLS = list("₩·…—")
# Kept when the source font has them (never synthesized).
OPTIONAL_SYMBOLS = list("‘’“”–•×°→←↑↓★☆♪℃㎞")
# Extra syllables beyond KS X 1001 are cheap and avoid a fallback font in the middle of a title.
KEEP_ALL_HANGUL_SYLLABLES = True

SYNTH_NOTE = "BYEOLPO subset; U+00B7 U+2026 U+2014 derived from period/hyphen"
EM_DASH_SIDE_BEARING = 0.04  # of the em
MIDDLE_DOT_HEIGHT = 0.5  # of the cap height


def find_one(src_dir: str, suffix: str) -> str:
    hits = sorted(f for f in os.listdir(src_dir) if f.lower().endswith(suffix.lower()))
    if not hits:
        raise SystemExit(f"error: no *{suffix} in {src_dir}")
    return os.path.join(src_dir, hits[0])


def find_licence(src_dir: str, hint: str) -> str:
    hits = sorted(f for f in os.listdir(src_dir) if hint in f.lower() and f.lower().endswith("ofl.txt"))
    if not hits:
        raise SystemExit(f"error: no *{hint}*OFL.txt in {src_dir} (the licence text must ship with the font)")
    return os.path.join(src_dir, hits[0])


def glyph_bounds(font: TTFont, name: str):
    glyph_set = font.getGlyphSet()
    pen = BoundsPen(glyph_set)
    glyph_set[name].draw(pen)
    return pen.bounds  # (xMin, yMin, xMax, yMax) or None


def add_glyph(font: TTFont, codepoint: int, name: str, parts, advance: int) -> None:
    """parts: [(base glyph name, affine 6-tuple)] flattened into one simple TrueType glyph."""
    glyph_set = font.getGlyphSet()
    pen = TTGlyphPen(glyph_set)
    for base, transform in parts:
        glyph_set[base].draw(TransformPen(pen, transform))
    glyph = pen.glyph()
    font["glyf"][name] = glyph
    glyph.recalcBounds(font["glyf"])
    font["hmtx"][name] = (int(round(advance)), int(getattr(glyph, "xMin", 0)))
    for table in font["cmap"].tables:
        if table.isUnicode():
            table.cmap[codepoint] = name


def synthesize_missing(font: TTFont) -> list[str]:
    """Adds · … — when absent. Returns the list of characters that were added."""
    cmap = font.getBestCmap()
    upm = font["head"].unitsPerEm
    added = []
    period = cmap.get(0x2E)
    hyphen = cmap.get(0x2D)

    if period:
        p_adv = font["hmtx"][period][0]
        p_box = glyph_bounds(font, period)
        if 0x2026 not in cmap and p_box:
            parts = [(period, (1, 0, 0, 1, i * p_adv, 0)) for i in range(3)]
            add_glyph(font, 0x2026, "uni2026", parts, 3 * p_adv)
            added.append("…")
        if 0x00B7 not in cmap and p_box:
            cap = getattr(font["OS/2"], "sCapHeight", 0) or 0
            if cap <= 0 and cmap.get(0x48):
                cap = glyph_bounds(font, cmap[0x48])[3]
            if cap <= 0:
                cap = 0.7 * upm
            dy = cap * MIDDLE_DOT_HEIGHT - (p_box[1] + p_box[3]) / 2
            add_glyph(font, 0x00B7, "uni00B7", [(period, (1, 0, 0, 1, 0, round(dy)))], p_adv)
            added.append("·")

    if hyphen and 0x2014 not in cmap:
        h_box = glyph_bounds(font, hyphen)
        if h_box and h_box[2] > h_box[0]:
            side = EM_DASH_SIDE_BEARING * upm
            scale = (upm - 2 * side) / (h_box[2] - h_box[0])
            add_glyph(font, 0x2014, "uni2014", [(hyphen, (scale, 0, 0, 1, side - h_box[0] * scale, 0))], upm)
            added.append("—")

    if added:
        # make it visible in the font itself that this is not the pristine upstream file
        for record in font["name"].names:
            if record.nameID == 5:
                record.string = f"{record.toUnicode()}; {SYNTH_NOTE}"
    return added


def build_one(src_path: str, out_path: str) -> dict:
    font = TTFont(src_path, recalcTimestamp=False)  # keep head.modified: reproducible output
    added = synthesize_missing(font)
    cmap = font.getBestCmap()

    wanted = set(ASCII + KS_X_1001_HANGUL + COMPAT_JAMO + REQUIRED_SYMBOLS + OPTIONAL_SYMBOLS)
    if KEEP_ALL_HANGUL_SYLLABLES:
        wanted.update(chr(c) for c in cmap if 0xAC00 <= c <= 0xD7A3)
    unicodes = sorted(ord(ch) for ch in wanted if ord(ch) in cmap)

    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["*"]
    options.name_IDs = ["*"]  # keep copyright + licence records (IDs 0, 13, 14)
    options.name_languages = ["*"]
    options.notdef_outline = True
    options.hinting = True  # small text on Windows still benefits; costs ~10 %
    options.drop_tables += ["DSIG"]  # a signature is void after subsetting
    options.recalc_timestamp = False
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)

    buffer = io.BytesIO()
    font.flavor = "woff2"
    font.save(buffer)
    data = buffer.getvalue()
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "wb") as fh:
        fh.write(data)

    final = TTFont(io.BytesIO(data)).getBestCmap()
    return {
        "bytes": len(data),
        "glyphs": len(font.getGlyphOrder()),
        "chars": len(final),
        "hangul": sum(1 for c in final if 0xAC00 <= c <= 0xD7A3),
        "added": added,
        "missing_required": [ch for ch in ASCII + KS_X_1001_HANGUL + REQUIRED_SYMBOLS if ord(ch) not in final],
        "optional_kept": [ch for ch in OPTIONAL_SYMBOLS if ord(ch) in final],
    }


def write_readme(out_dir: str, rows: list[dict]) -> None:
    total = sum(r["bytes"] for r in rows)
    lines = [
        "# Bundled fonts",
        "",
        "Generated by `tools/subset-fonts.py` - do not edit by hand. Both fonts are licensed under the",
        "SIL Open Font License 1.1 (full texts next to the files); neither declares a Reserved Font Name.",
        "",
        "| file | CSS `font-family` | licence | size | glyphs | characters | Hangul syllables |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in rows:
        lines.append(
            f"| `{r['file']}` | `\"{r['family']}\"` | `{r['licence']}` | {r['bytes'] / 1024:.1f} KB | {r['glyphs']} | {r['chars']} | {r['hangul']} |"
        )
    lines += [
        "",
        f"Total: {total / 1024:.1f} KB (budget {BUDGET_BYTES // 1024} KB).",
        "",
        "## Changes from the upstream files",
        "",
        "- Subset to: ASCII, the 2,350 Hangul syllables of KS X 1001 plus the other syllables present in the",
        "  source, the 51 compatibility jamo (ㄱ-ㅣ) and the symbols listed below. Converted to WOFF2.",
        "- U+00B7 `·`, U+2026 `…` and U+2014 `—` do not exist upstream. They were derived from the font's own",
        "  period and hyphen so that UI strings do not switch to a fallback font mid-line. The version string",
        f"  (name ID 5) carries the note \"{SYNTH_NOTE}\".",
        "- The digital signature table (DSIG) was dropped; hinting, kerning and the copyright/licence name",
        "  records were kept.",
        "",
        "## Coverage notes",
        "",
    ]
    for r in rows:
        missing = "".join(r["missing_required"]) or "none"
        lines.append(f"- **{r['family']}**: synthesized `{''.join(r['added']) or '-'}`; optional symbols kept `{''.join(r['optional_kept']) or '-'}`; missing from the required set: `{missing}`.")
    lines += [
        "",
        "Characters outside this set fall back to the next family in the CSS stack (see `css/fonts.css`).",
        "Body text never uses these files: it uses the system font stack `--bp-font-body`.",
        "",
    ]
    with open(os.path.join(out_dir, "README.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--src", default=os.environ.get("BYEOLPO_FONT_SRC"), help="directory with the source TTFs and their OFL.txt files (or $BYEOLPO_FONT_SRC)")
    parser.add_argument("--out", default=DEFAULT_OUT, help="output directory (default: assets/fonts)")
    parser.add_argument("--check", action="store_true", help="build into memory only and compare with the files on disk")
    args = parser.parse_args()
    if not args.src or not os.path.isdir(args.src):
        parser.error("--src <dir> is required (the upstream TTFs are not kept in the repository)")

    out_dir = args.out
    if args.check:
        import tempfile

        out_dir = tempfile.mkdtemp(prefix="byeolpo-fonts-")

    rows = []
    for suffix, licence_hint, out_name, family in FONTS:
        src = find_one(args.src, suffix)
        licence_src = find_licence(args.src, licence_hint)
        licence_name = f"OFL-{os.path.splitext(suffix)[0].split('-')[0]}.txt"
        info = build_one(src, os.path.join(out_dir, f"{out_name}.woff2"))
        shutil.copyfile(licence_src, os.path.join(out_dir, licence_name))
        info.update(file=f"{out_name}.woff2", family=family, licence=licence_name)
        rows.append(info)
        print(f"{info['file']:24s} {info['bytes'] / 1024:7.1f} KB  glyphs {info['glyphs']:5d}  chars {info['chars']:5d}  hangul {info['hangul']:5d}"
              f"  added [{''.join(info['added'])}]  missing [{''.join(info['missing_required'])}]")
    write_readme(out_dir, rows)

    total = sum(r["bytes"] for r in rows)
    print(f"total {total / 1024:.1f} KB (budget {BUDGET_BYTES // 1024} KB)")
    status = 0
    if total > BUDGET_BYTES:
        print("error: over the font budget", file=sys.stderr)
        status = 1
    if args.check:
        for r in rows:
            for name in (r["file"], r["licence"]):
                a = open(os.path.join(out_dir, name), "rb").read()
                path = os.path.join(args.out, name)
                same = os.path.exists(path) and open(path, "rb").read() == a
                print(f"check {name}: {'identical' if same else 'DIFFERENT'}")
                status = status or (0 if same else 1)
        shutil.rmtree(out_dir, ignore_errors=True)
    return status


if __name__ == "__main__":
    sys.exit(main())
