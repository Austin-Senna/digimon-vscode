"""Build resources/digimon-icons.woff, the one-glyph icon font behind `$(digimon-digivice)` in the status bar.

The status bar renders only font glyphs, in one colour, so the digivice is drawn here as pixels like the rest of the
extension's art. Run from the extension root after editing ROWS:

    uv run --with fonttools scripts/build_icon_font.py
"""

from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

# 16x16, '#' filled: antenna, notched body, square screen, one button on the left and two on the right.
ROWS = [
    "................",
    ".#..............",
    "..#.########....",
    "..###......###..",
    ".##..........##.",
    ".#............#.",
    ".#...######...#.",
    ".#...#....#.#.#.",
    ".#.#.#....#...#.",
    ".#...#....#.#.#.",
    ".#...######...#.",
    ".##..........##.",
    "..###......###..",
    "....########....",
    "................",
    "................",
]

GLYPH_NAME = "digivice"
CODEPOINT = 0xE001
UNITS_PER_EM = 1024
# The grid fills the whole em, sitting a little below the baseline so it centres on a line of text.
DESCENT = -128
OUTPUT = Path(__file__).resolve().parent.parent / "resources" / "digimon-icons.woff"


def filled_runs(row: str) -> list[tuple[int, int]]:
    """Return (start, end) column spans of consecutive filled pixels, end exclusive."""
    runs: list[tuple[int, int]] = []
    start: int | None = None
    for column, pixel in enumerate(row + "."):
        if pixel == "#" and start is None:
            start = column
        elif pixel != "#" and start is not None:
            runs.append((start, column))
            start = None
    return runs


def draw_glyph(rows: list[str]):
    """Draw one rectangle per run of filled pixels."""
    size = len(rows)
    if any(len(row) != size for row in rows):
        raise ValueError("ROWS must be square")
    unit = UNITS_PER_EM // size
    pen = TTGlyphPen(None)
    for index, row in enumerate(rows):
        top = DESCENT + (size - index) * unit
        bottom = top - unit
        for start, end in filled_runs(row):
            left, right = start * unit, end * unit
            pen.moveTo((left, bottom))
            pen.lineTo((left, top))
            pen.lineTo((right, top))
            pen.lineTo((right, bottom))
            pen.closePath()
    return pen.glyph()


def build(rows: list[str],
    out: Path,
) -> None:
    """Write a WOFF holding the digivice at CODEPOINT."""
    ascent = UNITS_PER_EM + DESCENT
    builder = FontBuilder(UNITS_PER_EM, isTTF=True)
    builder.setupGlyphOrder([".notdef", GLYPH_NAME])
    builder.setupCharacterMap({CODEPOINT: GLYPH_NAME})
    builder.setupGlyf({".notdef": TTGlyphPen(None).glyph(), GLYPH_NAME: draw_glyph(rows)})
    builder.setupHorizontalMetrics({".notdef": (UNITS_PER_EM, 0), GLYPH_NAME: (UNITS_PER_EM, 0)})
    builder.setupHorizontalHeader(ascent=ascent, descent=DESCENT)
    builder.setupNameTable({"familyName": "digimon-icons", "styleName": "Regular"})
    builder.setupOS2(sTypoAscender=ascent, sTypoDescender=DESCENT, usWinAscent=ascent, usWinDescent=-DESCENT)
    builder.setupPost()
    builder.font.flavor = "woff"
    builder.save(str(out))


if __name__ == "__main__":
    build(ROWS, OUTPUT)
    print(f"Wrote {OUTPUT} ({OUTPUT.stat().st_size} bytes)")
