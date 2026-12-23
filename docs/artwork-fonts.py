"""Refresh Lineform's artwork font manifest and glyph coverage with FontTools.

Run from any directory. Pass --source to copy approved originals and notices
from the local family directories before regenerating the data.
"""

import argparse
import base64
import json
import shutil
from itertools import groupby
from pathlib import Path

from fontTools.ttLib import TTFont


ROOT = Path(__file__).resolve().parents[1]
BUNDLE = ROOT / 'public' / 'library' / 'fonts'
FACES = (
    ('barlow-condensed-black', 'Barlow Condensed Black', 'Black', 'Barlow Condensed/BarlowCondensed-Black.ttf'),
    ('oswald-bold', 'Oswald Bold', 'Bold', 'Oswald/Oswald-Bold.ttf'),
    ('eb-garamond-regular', 'EB Garamond Regular', 'Regular', 'EB Garamond/EBGaramond-Regular.ttf'),
    ('newsreader-72pt-italic', 'Newsreader Display 72 pt Italic', 'Display 72 pt Italic', 'Newsreader/Newsreader72pt-Italic.ttf'),
    ('huiwen-mincho', '汇文明朝体 Regular', 'Regular', 'Huiwen Mincho/HuiwenMincho.ttf'),
    ('source-han-serif-sc-light', '思源宋体 SC Light', 'Light', 'Source Han Serif SC/SourceHanSerifSC-Light.otf'),
    ('source-han-serif-sc-heavy', '思源宋体 SC Heavy', 'Heavy', 'Source Han Serif SC/SourceHanSerifSC-Heavy.otf'),
    ('mantou-sans-regular', '饅頭黑體 Regular', 'Regular', 'Mantou Sans/MantouSans-Regular.ttf'),
    ('chenyuluoyan-2-thin', '辰宇落雁體 Thin 2.0', 'Thin 2.0', 'ChenYuluoyan/ChenYuluoyan-2.0-Thin.ttf'),
    ('rocknroll-one-regular', 'RocknRoll One Regular', 'Regular', 'RocknRoll One/RocknRollOne-Regular.ttf'),
    ('klee-one-regular', 'Klee One Regular', 'Regular', 'Klee One/KleeOne-Regular.ttf'),
    ('noto-serif-jp-black', 'Noto Serif JP Black', 'Black', 'Noto Serif JP/NotoSerifJP-Black.otf'),
    ('noto-serif-jp-regular', 'Noto Serif JP Regular', 'Regular', 'Noto Serif JP/NotoSerifJP-Regular.otf'),
)


def varint(value):
    while value >= 128:
        yield 128 | (value & 127)
        value >>= 7
    yield value


def encode_ranges(codepoints):
    """Encode gaps and lengths of contiguous code point ranges as varints."""
    packed = bytearray()
    previous_end = -1
    for _, group in groupby(enumerate(sorted(set(codepoints))), lambda pair: pair[1] - pair[0]):
        _, start = next(group)
        end = start
        for _, end in group:
            pass
        packed.extend(varint(start - previous_end - 1))
        packed.extend(varint(end - start))
        previous_end = end
    return base64.b64encode(packed).decode('ascii')


def coverage(font):
    glyphs = (point for point, glyph in font.getBestCmap().items() if glyph != '.notdef')
    variants = {}
    for table in font['cmap'].tables:
        if table.format == 14:
            for selector, pairs in table.uvsDict.items():
                variants.setdefault(selector, set()).update(point for point, glyph in pairs if glyph != '.notdef')
    return {
        'ranges': encode_ranges(glyphs),
        'variants': {selector: encode_ranges(points) for selector, points in sorted(variants.items())},
    }


def runtime_path(filename):
    return f'library/fonts/{filename}'


def generate(source):
    BUNDLE.mkdir(parents=True, exist_ok=True)
    manifest = []
    maps = []
    face_maps = {}
    for font_id, name, face, relative in FACES:
        original = Path(relative)
        is_huiwen = font_id == 'huiwen-mincho'
        license_file = 'LICENSE-NOTES.txt' if is_huiwen else 'OFL.txt'
        bundled_license = f'{original.parent.name.replace(" ", "")}-{license_file}'
        bundled_font = BUNDLE / original.name
        if source:
            shutil.copyfile(source / original, bundled_font)
            shutil.copyfile(source / original.parent / license_file, BUNDLE / bundled_license)

        with TTFont(bundled_font, lazy=True) as font:
            names = font['name']
            creator = '特里王（天王帝廷）' if is_huiwen else names.getDebugName(9)
            rights = '按作者发布的授权条件使用' if is_huiwen else names.getDebugName(0)
            manifest.append({
                'id': font_id, 'name': name, 'face': face, 'weight': font['OS/2'].usWeightClass,
                'style': 'italic' if font['OS/2'].fsSelection & 1 else 'normal',
                'path': runtime_path(bundled_font.name), 'source': relative, 'creator': creator,
                'license': '作者授权（见随附说明）' if is_huiwen else 'SIL Open Font License 1.1',
                'licensePath': runtime_path(bundled_license), 'attribution': rights,
            })
            glyph_map = coverage(font)
            if glyph_map not in maps:
                maps.append(glyph_map)
            face_maps[font_id] = maps.index(glyph_map)

    def write_json(path, data, **kwargs):
        path.write_text(json.dumps(data, ensure_ascii=False, **kwargs) + '\n', encoding='utf-8')

    write_json(ROOT / 'src' / 'artwork-fonts.json', manifest, indent=2)
    write_json(ROOT / 'src' / 'font-coverage.json', {'faces': face_maps, 'maps': maps}, separators=(',', ':'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, help='Directory containing the local font family folders')
    generate(parser.parse_args().source)
