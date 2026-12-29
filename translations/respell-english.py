#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
respell-english.py — give a translation CSV the American spelling its English texts have now.

    python3 translations/respell-english.py their-file.csv      # rewrites the file

FOR THE MAINTAINER. The application's English went from British to American spelling in December
2026. A CSV sent out before that still says "colour" beside a good translation, and the scripts
that take a CSV back in compare the English and drop a row whose English changed. Run this on such
a file first: a row whose English differs from `ui/src/i18n/en.ts` by the spelling of the WORDS
below and by nothing else gets the English of today, also where its `notes` quote that text. A row
that says something else now is left as it is, and so is every translation. A torn file (a row with
a cell too many or too few, a lost quote, another header) is refused and stays as it was.

Needs what `translations/it/make-kit.py` needs, and reads the catalog through it.
"""

import csv
import importlib.util
import io
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent

COLUMNS = ['priority', 'key', 'english', 'do_not_translate', 'notes']    # the language is the fourth
LANGUAGES = ('italian', 'portuguese', 'russian', 'chinese')

# Every word in which a kit and the catalog differed by spelling alone.
WORDS = dict(pair.split(':') for pair in '''
acknowledgement:acknowledgment acknowledgements:acknowledgments afterwards:afterward
analysed:analyzed behaviour:behavior cancelled:canceled catalogue:catalog centre:center
centred:centered centres:centers colour:color colours:colors dialled:dialed disc:disk
favourites:favorites favours:favors grey:gray greyed:grayed greyline:grayline licence:license
licences:licenses manoeuvred:maneuvered modelled:modeled neighbour:neighbor neighbours:neighbors
programme:program round:around travelling:traveling unrecognised:unrecognized
'''.split())


def respelled(m):
    word = m.group(0)
    new = WORDS.get(word.lower(), word)
    return new.capitalize() if word[0].isupper() and new != word else new


def american(text):
    return re.sub(r'[A-Za-z]+', respelled, text)


def load_whole(path):
    """The header and every row, or a ValueError that names the line of the first torn row."""
    data = path.read_bytes()
    try:
        text = data.decode('utf-8-sig')
    except UnicodeDecodeError as e:
        raise ValueError('line %d: not UTF-8 text' % (data.count(b'\n', 0, e.start) + 1))
    first = text.partition('\n')[0]        # Excel may save semicolons, see load_csv in make-kit.py
    reader = csv.reader(io.StringIO(text, newline=''), strict=True,
                        delimiter=';' if first.count(';') > first.count(',') else ',')
    header, rows, line = None, [], 1
    try:
        for cells in reader:
            if header is None:
                header = cells
                if len(cells) != 6 or cells[:3] + cells[4:] != COLUMNS or cells[3] not in LANGUAGES:
                    raise ValueError('line 1: not the header of a translation CSV: %s' % ', '.join(cells))
            elif cells and len(cells) != len(header):
                raise ValueError('line %d: %d cells instead of %d (a comma or a quote too many or too few?)'
                                 % (line, len(cells), len(header)))
            elif cells:
                rows.append(dict(zip(header, cells)))
            line = reader.line_num + 1
    except csv.Error as e:
        raise ValueError('line %d: a quote is missing or left over (%s)' % (line, e))
    if not rows:
        raise ValueError('line %d: the file ends without a single row' % line)
    return header, rows


def replace_whole(path, header, rows):
    """Write beside the file and swap at the end, so a full disk or a stop halfway loses nothing."""
    if not os.access(path, os.W_OK):        # the swap itself would not ask
        raise PermissionError('the file is write-protected')
    fd, new = tempfile.mkstemp(dir=path.parent, prefix=path.name + '.')
    try:
        with open(fd, 'w', encoding='utf-8', newline='') as fh:
            out = csv.DictWriter(fh, header, quoting=csv.QUOTE_ALL, lineterminator='\n')
            out.writeheader()
            out.writerows(rows)
        if load_whole(Path(new)) != (header, rows):
            raise ValueError('the new file does not read back the same')
        shutil.copymode(path, new)
        os.replace(new, path)
    except BaseException:
        os.unlink(new)
        raise


def main(argv):
    if len(argv) != 2:
        print(__doc__)
        return 2
    spec = importlib.util.spec_from_file_location('make_kit', ROOT / 'translations/it/make-kit.py')
    kit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(kit)
    now = {}
    for key, value in kit.load_catalog(ROOT / 'ui/src/i18n/en.ts').items():
        if isinstance(value, str):
            now[key] = value
        else:                    # a form English does not use carries the text of `other`
            now.update(('%s::%s' % (key, f), value.get(f, value['other'])) for f in kit.PLURAL_FORMS)
    for key, value in kit.load_splash(ROOT / 'ui/public/splashscreen.html').items():
        now[kit.SPLASH_PREFIX + key] = value

    path = Path(argv[1]).resolve()
    try:
        header, rows = load_whole(path)
    except (OSError, ValueError) as e:
        print('REFUSED, nothing written: %s: %s' % (argv[1], e), file=sys.stderr)
        return 1
    done = other = 0
    for r in rows:
        old, new = r['english'], now.get(r['key'])
        if new is None or new == old:
            continue
        if american(new) != american(old):
            other += 1
            continue
        r['english'] = new
        r['notes'] = r['notes'].replace('"%s"' % old, '"%s"' % new)
        done += 1
    try:
        replace_whole(path, header, rows)
    except (OSError, ValueError) as e:
        print('REFUSED, the file is as it was: %s: %s' % (argv[1], e), file=sys.stderr)
        return 1
    print('%s: %d rows respelled, %d left whose English says something else now'
          % (argv[1], done, other), file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
