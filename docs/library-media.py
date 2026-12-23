from pathlib import Path
import json
import math
import os
import random
import xml.etree.ElementTree as ET

from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[1]
MEDIA = ROOT / "public" / "library" / "media"
TEMP = Path(os.environ["TEMP"])
ORIGINAL = "Original Lineform artwork"
ASSETS = []
PHOTO_CATALOG = [
    ("wave", "塞特湾的大浪", 261941, "Gustave Le Gray", (0.01, 0.015, 0.99, 0.985)),
    ("clouds", "云习作", 301885, "Gustave Le Gray", (0.045, 0.038, 0.957, 0.97)),
    ("falls", "优胜美地瀑布", 286511, "Carleton E. Watkins", (0.126, 0.087, 0.878, 0.842)),
    ("algae", "蓝晒藻类", 291565, "Anna Atkins", (0.064, 0.062, 0.842, 0.879)),
]


def emit(id, name, kind, filename, size, *, source=ORIGINAL, creator="Lineform", thumbnail=None,
         license="CC0 1.0", attribution="None required."):
    return dict(id=id, name=name, kind=kind, path=f"/library/media/{filename}",
                thumbnail=f"/library/media/{thumbnail or filename}", source=source, creator=creator,
                license=license, attribution=attribution, width=size[0], height=size[1])


def raster(id, name, kind, image, **metadata):
    suffix = "webp" if kind == "image" else "png"
    large, small = f"{id}.{suffix}", f"{id}-thumb.{suffix}"
    if kind == "image":
        image.save(MEDIA / large, quality=85, method=6)
    else:
        image.save(MEDIA / large, optimize=True)
    thumb = image.copy()
    thumb.thumbnail((304, 304), Image.Resampling.LANCZOS)
    thumb.save(MEDIA / small, quality=82, optimize=True)
    ASSETS.append(emit(id, name, kind, large, image.size, thumbnail=small, **metadata))


def make_photographs():
    for id, name, museum_id, creator, bounds in PHOTO_CATALOG:
        for name_candidate in (f"lineform-{id}.jpg", f"lineform-{id}-web.jpg"):
            try:
                with Image.open(TEMP / name_candidate) as source:
                    source.load()
                    image = ImageOps.exif_transpose(source).convert("RGB")
                break
            except OSError:
                continue
        else:
            raise FileNotFoundError(f"No complete asset image downloaded for {id}.")
        w, h = image.size
        left, top, right, bottom = bounds
        image = image.crop((round(w*left), round(h*top), round(w*right), round(h*bottom)))
        image.thumbnail((1860, 1860), Image.Resampling.LANCZOS)
        raster(id, name, "image", image,
               source=f"https://www.metmuseum.org/art/collection/search/{museum_id}", creator=creator,
               license="Public domain artwork / Met Open Access (CC0 1.0)",
               attribution="None required. Suggested credit: The Metropolitan Museum of Art.")


def validate_vector(file):
    safe_tags = {"svg", "g", "circle", "path", "rect", "ellipse", "line", "polyline", "polygon"}
    safe_attrs = {"viewBox", "x", "y", "cx", "cy", "r", "rx", "ry", "width", "height", "d", "x1", "y1", "x2", "y2",
                  "fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin",
                  "opacity", "transform", "points"}
    raw = file.read_text(encoding="utf-8-sig")
    assert "!" not in raw and "?" not in raw, f"Declined declarations in {file}"
    root = ET.fromstring(raw)
    for element in root.iter():
        assert element.tag.startswith("{http://www.w3.org/2000/svg}"), file
        assert element.tag.split("}")[-1] in safe_tags, file
        for key, value in element.attrib.items():
            assert key in safe_attrs and "url" not in value.lower(), file
    return tuple(map(int, root.get("viewBox").split()[2:]))


def make_decorations():
    for id, name in (("cross-orbit", "交线印记"), ("moon-grid", "天体轨道"), ("postmark", "邮戳印记")):
        filename = f"{id}.svg"
        ASSETS.append(emit(id, name, "decoration", filename, validate_vector(MEDIA / filename)))


def make_cutouts():
    seed = random.Random(748)
    canvas = Image.new("RGBA", (780, 780))
    pen = ImageDraw.Draw(canvas)
    for index in range(38):
        angle = (index / 38) * math.tau
        r = seed.uniform(296, 363)
        point = (390+math.cos(angle)*r, 390+math.sin(angle)*r)
        cross = 34+(index%5)*6
        rgb = (173-index%5*8, 60+index%6*4, 40+index%3*4, 247)
        pen.ellipse((point[0]-cross, point[1]-cross, point[0]+cross, point[1]+cross), fill=rgb)
    pen.ellipse((70, 70, 710, 710), fill=(126, 52, 39, 255))
    pen.ellipse((102, 102, 678, 678), fill=(177, 77, 54, 255))
    pen.ellipse((150, 150, 630, 630), fill=(140, 51, 44, 255))
    for _ in range(16000):
        x, y = seed.randrange(46, 734), seed.randrange(46, 734)
        r = math.hypot(x-390, y-390)
        if 265 < r < 320 and canvas.getpixel((x, y))[3] > 0:
            value = seed.randrange(65, 235)
            pen.point((x, y), (value, value//2, value//3, seed.randrange(100, 210)))
    raster("wax-seal", "朱红蜡印", "cutout", canvas)

    canvas = Image.new("RGBA", (782, 860))
    pen = ImageDraw.Draw(canvas)
    for step in range(8, 98, 10):
        y = 790-step*7
        x = 280 + step*2
        reach = int(77 + min(step, 100-step)*2.4)
        shade = (38+step//4, 68+step//3, 54+step//5, 255)
        pen.polygon([(x, y+12), (x-reach, y-113), (x-reach+21, y-146), (x-26, y-82)], fill=shade)
        pen.polygon([(x, y-1), (x+reach, y-143), (x+reach-43, y-152), (x+33, y-96)], fill=shade)
        pen.line((x, y+3, x-reach+14, y-129), fill=(104, 139, 114, 180), width=2)
        pen.line((x, y-6, x+reach-22, y-143), fill=(104, 139, 114, 180), width=2)
    pen.line([(276, 826), (327, 676), (379, 459), (435, 243), (479, 49)],
             fill=(83, 103, 74, 255), width=13)
    raster("leaf-study", "枝叶剪影", "cutout", canvas)


def make_textures():
    random_source = random.Random(4114)
    size = 750
    surface = Image.new("RGBA", (size, size))
    surface.putdata([(44, 30, 12, min(74, int(random_source.expovariate(1/14)))) for _ in range(size*size)])
    raster("paper-grain", "细纸纹", "texture", surface)
    surface = Image.new("RGBA", (size, size))
    draw = ImageDraw.Draw(surface)
    for y in range(-6, size + 8, 9):
        for x in range(-6, size + 8, 9):
            radius = random_source.uniform(0.6, 2.5)
            a = random_source.randint(31, 164)
            dx, dy = random_source.uniform(-.8, .8), random_source.uniform(-.8, .8)
            draw.ellipse((x+dx-radius, y+dy-radius, x+dx+radius, y+dy+radius), fill=(37, 30, 23, a))
    raster("ink-screen", "油墨网点", "texture", surface.filter(ImageFilter.GaussianBlur(.38)))


if __name__ == "__main__":
    MEDIA.mkdir(parents=True, exist_ok=True)
    make_decorations()
    make_cutouts()
    make_textures()
    make_photographs()
    manifest = MEDIA.parent / "assets.json"
    manifest.write_text(json.dumps(ASSETS, ensure_ascii=False, indent=2) + "\n", encoding="utf8")


