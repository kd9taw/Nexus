#!/usr/bin/env python3
"""scripts/subset-fonts.py — cut a bundled interface font down to the scripts the interface needs.

WHAT. Writes one WOFF2 file holding the input font's glyphs for the Latin, Cyrillic, Common and
Inherited Unicode scripts, plus the basic Greek letters U+0391-U+03C9. Latin covers English,
German, Spanish, French and Italian; Cyrillic covers Russian. Common is the digits, punctuation,
arrows and symbols every language shares. The Greek letters are kept because the interface writes
them as technical symbols (delta, sigma, lambda, pi), not as Greek text. Japanese and Chinese are
not in the bundled fonts at all: the browser draws them from the system's CJK fonts, which the
font-stack tokens name after the bundled family. Private-use codepoints and the rest of Greek are
dropped.

KEEPS. Every OpenType layout feature (tabular figures, the slashed zero, contextual alternates),
every variation axis, and the whole name table, so the copyright and licence records the
upstream font carries stay in the subset. The SIL Open Font License 1.1 allows a modified font to
keep its name unless the font declares a Reserved Font Name; neither bundled font declares one
(ui/src/assets/fonts/README.md).

NEEDS. fontTools with brotli (`pip install fonttools brotli`, in a virtual environment). The
versions that produced the committed files are in ui/src/assets/fonts/README.md.

usage: scripts/subset-fonts.py <upstream-font> <out.woff2>
"""
import sys

from fontTools import unicodedata
from fontTools.subset import main as pyftsubset
from fontTools.ttLib import TTFont

KEEP_SCRIPTS = {'Latn', 'Cyrl', 'Zyyy', 'Zinh'}
GREEK_LETTERS = range(0x0391, 0x03C9 + 1)


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    source, output = sys.argv[1:]
    codepoints = sorted(cp for cp in TTFont(source).getBestCmap()
                        if unicodedata.script(cp) in KEEP_SCRIPTS or cp in GREEK_LETTERS)
    pyftsubset([source, '--unicodes=' + ','.join(f'U+{cp:04X}' for cp in codepoints),
                '--layout-features=*', '--name-IDs=*', '--name-languages=*', '--notdef-outline',
                '--flavor=woff2', f'--output-file={output}'])


if __name__ == '__main__':
    main()
