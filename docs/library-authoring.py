from pathlib import Path
import json
import sys

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "src" / "library" / "templates"
RATIOS = ("1:1", "4:5", "3:4", "9:16", "16:9")
SIZES = ((1080, 1080), (1080, 1350), (1080, 1440), (1080, 1920), (1920, 1080))
BANDS = ("very-short", "short", "medium", "long")


def base(id, name, frame, *, decorative=False, opacity=1, rotation=0):
    x, y, w, h = frame
    layer = {"id": id, "name": name, "x": x, "y": y, "w": w, "h": h,
             "rotation": rotation, "visible": True, "locked": False, "opacity": opacity}
    if decorative:
        layer["decorative"] = True
    return layer


def paper(width, height, fill):
    return dict(base("paper", "纸张", (0, 0, width, height), decorative=True), kind="paper", fill=fill)


def shape(id, name, frame, fill, kind="rect", *, stroke=None, stroke_width=7, rotation=0):
    layer = dict(base(id, name, frame, rotation=rotation), kind="shape", shape=kind, fill=fill)
    if stroke:
        layer.update(stroke=stroke, strokeWidth=stroke_width)
    return layer


def picture(id, name, frame, asset_id, *, kind="image", fit="cover", crop=(.5, .5, 1),
            opacity=1, gray=0, decorative=False):
    return dict(base(id, name, frame, opacity=opacity, decorative=decorative), kind=kind, assetId=asset_id,
                fit=fit, cropX=crop[0], cropY=crop[1], cropZoom=crop[2], grayscale=gray)


def text(id, name, frame, size, ink, *, copy="", lang="en", font="mono-en", weight=400, tracking=0,
         leading=1.16, align="left", vertical="top", minimum=16, binding=None, focal=None, rotation=0):
    layer = dict(base(id, name, frame, rotation=rotation), kind="text", text=copy, language=lang,
                 style=dict(font=font, weight=weight, size=size, tracking=tracking, color=ink, baseline=0),
                 ranges=[], lineHeight=leading, align=align, vertical=vertical, minSize=minimum, autoFit=True)
    if binding:
        layer["binding"] = binding
    if focal:
        layer.update(compound=True, focalRule=focal[0], focalStyle=focal[1])
    return layer


def label(id, name, copy, frame, ink, *, size=25, align="left", rotation=0):
    return text(id, name, frame, size, ink, copy=copy, tracking=2.5, align=align, rotation=rotation)


def quote(frame, size, ink, *, face="serif", weight=500, align="left", vertical="middle", minimum=27,
          leading=1.22, focal=None):
    return text("quote", "正文", frame, size, ink, lang="auto", font=f"{face}-zh" if face != "mono" else "mono-en", weight=weight,
                minimum=minimum, align=align, vertical=vertical, leading=leading, binding="quote", focal=focal)


def credits(frame, ink, *, align="left", include_page=True, size=24):
    x, y, w, h = frame
    fields = (("author", "署名"), ("source", "来源"), ("page", "页码")) if include_page else (("author", "署名"), ("source", "来源"))
    return [
        text(key, name, (x, y + i * h, w, h), size, ink, lang="auto", font="sans-zh", weight=500,
             minimum=15, binding=key, align=align)
        for i, (key, name) in enumerate(fields)
    ]


def date(frame, ink, size, *, align="left", font="mono-en", weight=400, leading=1.0):
    return text("date", "日期", frame, size, ink, lang="en", font=font, weight=weight, leading=leading,
                minimum=20, binding="date", align=align, vertical="middle")


def family(id, name, description, format, strategy, face, palette, band_ids, layouts):
    font_map = {language: f"{face}-{language}" for language in ("zh", "en", "ja")}
    if face == "mono":
        font_map.update(zh="sans-zh", ja="sans-ja")
    variants = {}
    for ratio, (width, height), layers in zip(RATIOS, SIZES, layouts):
        variants[ratio] = dict(width=width, height=height, objects=[paper(width, height, palette[0]), *layers])
    return dict(id=id, name=name, description=description, format=format, strategy=strategy,
                languages=["zh", "en", "ja"], bands=[BANDS[i] for i in band_ids],
                typography=font_map, palette=palette, variants=variants)


def redline():
    cream, ink, red, quiet = "#EDE8DA", "#24201D", "#9F3128", "#655446"
    plans = [
        ((96, 258, 862, 475), 116, (96, 767, 680, 34), (858, 90, 107, 107), 905),
        ((96, 326, 874, 601), 121, (96, 964, 665, 40), (832, 88, 144, 144), 1175),
        ((96, 374, 852, 639), 118, (96, 1053, 680, 40), (832, 100, 144, 144), 1265),
        ((95, 530, 852, 786), 133, (95, 1385, 670, 40), (825, 134, 142, 142), 1717),
        ((468, 167, 1290, 631), 134, (482, 824, 840, 35), (103, 198, 207, 207), 938),
    ]
    layouts = []
    for index, (copy_frame, size, credit_frame, mark_frame, footer) in enumerate(plans):
        width, height = SIZES[index]
        wide = index == 4
        margin = 96
        line_end = width - 2 * margin
        layouts.append([
            shape("rule-top", "上分隔线", (margin, 63 if wide else 69, line_end, 3), red),
            picture("signal", "交线印记", mark_frame, "cross-orbit", kind="decoration", fit="contain"),
            label("series", "系列名称", "FIELD NOTES", (margin, 118, 300, 40), red, size=26),
            label("number", "系列编号", "N° 01", (margin, 157, 300, 45), quiet, size=23),
            *([shape("spine", "边栏分隔线", (382, 110, 3, 730), red)] if wide else
              [shape("spine", "版心标记", (margin, copy_frame[1]-26, 38, 3), red)]),
            quote(copy_frame, size, ink, weight=560, minimum=37, focal=("first", {"color": red, "weight": 740})),
            *credits(credit_frame, quiet, size=27),
            shape("rule-bottom", "下分隔线", (margin, footer, line_end, 3), red),
            label("edition", "版别", "OBSERVATIONS", (margin, footer + 31, 430, 45), quiet, size=24),
            label("sheet", "页标", "A / 01", (width - 324, footer + 31, 228, 45), red, size=25, align="right"),
        ])
    return family("redline", "红线札记", "暖纸、红线与局部强调", "quote", "text", "serif",
                  (cream, ink, red, quiet), (0, 1, 2), layouts)



def type_block():
    paper_ink, ink, acid = "#DADF45", "#1C1E17", "#282B19"
    plans = [
        ((79, 241, 913, 630), 131, (76, 891, 710, 33), (76, 80, 916, 108), 998),
        ((79, 268, 911, 800), 144, (76, 1110, 730, 31), (76, 90, 928, 117), 1254),
        ((79, 290, 913, 820), 149, (76, 1163, 730, 33), (76, 96, 928, 123), 1340),
        ((78, 340, 917, 1190), 156, (76, 1590, 740, 38), (76, 121, 928, 144), 1808),
        ((415, 105, 1414, 760), 156, (423, 894, 920, 38), (76, 105, 261, 754), 1002),
    ]
    layouts = []
    for index, (frame, size, credit, banner, baseline) in enumerate(plans):
        width, _ = SIZES[index]
        layouts.append([
            shape("banner", "色块", banner, ink),
            label("series", "系列名称", "TYPE STUDIES", (banner[0]+23, banner[1]+29, banner[2]-34, 43), paper_ink, size=31),
            shape("rule", "底线", (76, baseline, width-152, 7), ink),
            quote(frame, size, ink, face="sans", weight=790, minimum=32, leading=1.13, vertical="middle",
                  focal=("last", {"weight": 410, "tracking": 2.4})),
            *credits(credit, acid, size=25),
        ])
    return family("type-block", "声量", "高反差色块与紧凑无衬线", "quote", "text", "sans",
                  (paper_ink, ink, acid), (1, 2, 3), layouts)


def almanac():
    cream, ink, vermilion = "#F5EBDD", "#242521", "#B43D2F"
    plans = [
        ((90, 207, 898, 172), (92, 455, 896, 370), 74, (92, 854, 740, 33), 412),
        ((90, 235, 900, 224), (91, 548, 902, 507), 83, (92, 1098, 741, 37), 508),
        ((90, 245, 900, 243), (91, 592, 902, 550), 84, (92, 1194, 741, 36), 546),
        ((92, 300, 896, 326), (92, 775, 896, 728), 94, (92, 1600, 741, 36), 704),
        ((96, 325, 668, 220), (837, 206, 987, 588), 85, (838, 825, 880, 36), 772),
    ]
    layouts = []
    for i, (date_frame, copy_frame, size, credit, divider) in enumerate(plans):
        width, height = SIZES[i]
        wide = i == 4
        layouts.append([
            shape("frame", "页框", (65, 63, width-130, height-126), "#00000000", stroke=vermilion, stroke_width=3),
            shape("divider", "时间分隔线", (divider, 101, 3, height-202) if wide else (90, divider, 900, 3), vermilion),
            label("series", "系列名称", "DAYBOOK", (92, 97, 340, 43), vermilion, size=30),
            date(date_frame, vermilion, 115 if wide else 142, leading=1.0),
            quote(copy_frame, size, ink, weight=510, minimum=30, leading=1.25),
            *credits(credit, ink, include_page=False, size=25),
        ])
    return family("almanac", "日录", "界线分开日期与留白", "calendar", "text", "serif",
                  (cream, ink, vermilion), (0, 1, 2), layouts)


def phase():
    paper_ink, ink, grey = "#202839", "#F5E5C9", "#A6B0BB"
    plans = [
        ((93, 580, 886, 284), (90, 234, 900, 151), (841, 87, 146, 146), (93, 887, 730, 36), 490, 75),
        ((93, 672, 886, 431), (90, 275, 900, 173), (826, 99, 159, 159), (93, 1148, 730, 36), 568, 80),
        ((93, 732, 886, 459), (90, 291, 900, 177), (826, 113, 159, 159), (93, 1238, 730, 36), 619, 82),
        ((93, 895, 886, 681), (90, 371, 900, 213), (780, 132, 205, 205), (93, 1685, 730, 36), 760, 93),
        ((924, 212, 892, 592), (96, 478, 710, 192), (98, 184, 245, 245), (926, 848, 800, 37), 842, 85),
    ]
    layouts = []
    for index, (q, d, orbit, credit, divider, size) in enumerate(plans):
        width, height = SIZES[index]
        layouts.append([
            shape("line", "刻度分隔线", (divider, 89, 2, height-178) if index == 4 else (91, divider, 899, 2), grey),
            picture("signal", "天体轨道", orbit, "moon-grid", kind="decoration", fit="contain"),
            label("series", "系列名称", "DAILY CYCLE", (91, 95, 405, 41), grey, size=26),
            date(d, ink, 125 if index == 4 else 142, font="sans-en", weight=780),
            quote(q, size, ink, face="mono", weight=400, minimum=30, leading=1.23),
            *credits(credit, grey, include_page=False, size=24),
        ])
    return family("phase", "日相", "深色、刻度与等宽日期", "calendar", "text", "mono",
                  (paper_ink, ink, grey), (1, 2, 3), layouts)


def stamp():
    warm, ink, mark = "#EFE0C6", "#362D25", "#A24C37"
    plans = [
        ((88, 306, 904, 501), (89, 845, 750, 35), (818, 94, 169, 169), 81),
        ((92, 336, 896, 726), (94, 1100, 754, 37), (810, 99, 177, 177), 93),
        ((92, 353, 896, 795), (94, 1190, 754, 37), (805, 103, 182, 182), 99),
        ((92, 448, 896, 1052), (94, 1587, 754, 40), (779, 130, 208, 208), 123),
        ((511, 222, 1320, 547), (512, 829, 820, 36), (116, 332, 255, 255), 98),
    ]
    layouts = []
    for i, (q, credit, icon, top) in enumerate(plans):
        width, height = SIZES[i]
        frame = (63, 61, width-126, height-122)
        layouts.append([
            shape("frame", "卡边", frame, "#00000000", stroke=mark, stroke_width=3),
            picture("stamp", "邮戳印记", icon, "postmark", kind="decoration", fit="contain"),
            label("series", "系列名称", "POST / CARTE", (90, top+19, 420, 46), mark, size=29),
            quote(q, 97 if i != 4 else 112, ink, weight=480, minimum=34, leading=1.3),
            *credits(credit, mark, include_page=False),
        ])
    return family("stamp", "寄出之前", "邮戳与开阔的寄语区", "postcard", "text", "serif",
                  (warm, ink, mark), (0, 1, 2), layouts)


def letter_fold():
    white, ink, blue = "#EAECE6", "#142937", "#273F89"
    plans = [
        ((210, 249, 760, 565), (214, 842, 700, 34), (0, 0, 129, 1080), (212, 89, 730, 44)),
        ((215, 295, 765, 759), (215, 1118, 724, 37), (0, 0, 130, 1350), (213, 96, 726, 47)),
        ((215, 307, 765, 837), (215, 1210, 724, 37), (0, 0, 130, 1440), (213, 103, 726, 47)),
        ((220, 383, 762, 1174), (222, 1616, 700, 37), (0, 0, 137, 1920), (218, 131, 724, 47)),
        ((638, 231, 1165, 545), (640, 836, 1000, 40), (0, 0, 513, 1080), (108, 116, 363, 50)),
    ]
    layouts = []
    for i, (q, credit, stripe, title) in enumerate(plans):
        wide = i == 4
        layouts.append([
            shape("stripe", "折页色带", stripe, blue),
            shape("mark", "方形印记", (57, 115, 16, 16) if not wide else (106, 238, 48, 48), white),
            label("series", "系列名称", "CORRESPONDENCE", title, white if wide else blue, size=27),
            quote(q, 96 if not wide else 110, ink, face="sans", minimum=33, weight=660,
                  focal=("middle", {"color": blue, "weight": 800})),
            *credits(credit, blue, include_page=False),
        ])
    return family("letter-fold", "折页来信", "蓝色边栏与可编辑局部重音", "postcard", "text", "sans",
                  (white, ink, blue), (1, 2, 3), layouts)


def chapter():
    white, ink, green = "#EBECDC", "#263029", "#58624D"
    plans = [
        ((127, 196, 820, 667), 50, (129, 889, 750, 30), 135),
        ((132, 222, 814, 855), 54, (131, 1112, 750, 36), 151),
        ((132, 239, 814, 925), 56, (131, 1201, 750, 36), 165),
        ((132, 290, 814, 1285), 59, (131, 1639, 750, 37), 214),
        ((553, 144, 1056, 690), 60, (555, 864, 985, 37), 415),
    ]
    layouts = []
    for i, (q, size, credit, divider) in enumerate(plans):
        width, height = SIZES[i]
        wide = i == 4
        layouts.append([
            picture("texture", "轻微纸纹", (0, 0, width, height), "paper-grain", kind="texture", opacity=.34, decorative=True),
            shape("spine", "栏线", (divider, 98, 2, 880) if wide else (130, divider, 818, 2), green),
            label("series", "系列名称", "READING ROOM", (127, 86 if not wide else 167, 352, 42), green, size=25),
            quote(q, size, ink, weight=480, minimum=27, leading=1.44, vertical="top"),
            *credits(credit, green, size=24),
        ])
    return family("chapter", "阅读室", "宋体长列、疏朗行距与窄栏线", "excerpt", "text", "serif",
                  (white, ink, green), (2, 3), layouts)


def index_card():
    pink, ink, rust = "#EEDDE0", "#3C2326", "#7A3B46"
    plans = [
        ((100, 228, 879, 571), (100, 842, 820, 34), (100, 83, 880, 95), 61),
        ((100, 232, 879, 800), (100, 1085, 820, 39), (100, 88, 880, 100), 64),
        ((100, 247, 879, 875), (100, 1184, 820, 39), (100, 92, 880, 104), 65),
        ((100, 305, 879, 1205), (100, 1571, 820, 39), (100, 117, 880, 117), 67),
        ((516, 179, 1274, 617), (518, 844, 1050, 35), (100, 88, 318, 869), 66),
    ]
    layouts = []
    for index, (q, credit, banner, size) in enumerate(plans):
        layouts.append([
            shape("banner", "索引色块", banner, rust),
            label("series", "系列名称", "COMMONPLACE", (banner[0]+21, banner[1]+22, banner[2]-39, 49), pink, size=31),
            quote(q, size, ink, face="sans", weight=510, minimum=26, leading=1.4,
                  vertical="top", focal=("first", {"weight": 790})),
            *credits(credit, rust, size=26),
        ])
    return family("index-card", "摘录索引", "索引色块与舒展的阅读列", "excerpt", "text", "sans",
                  (pink, ink, rust), (1, 2, 3), layouts)

def image_family(id, name, description, format, face, palette, asset, title, plans, *,
                 bands=(0, 1, 2, 3), weight=530, line=1.25, gray=0, label_align="left",
                 border=False, texture=False):
    _, ink, accent = palette[:3]
    layouts = []
    for i, plan in enumerate(plans):
        width, height = SIZES[i]
        image_frame, crop, q, size, footer, series, split = plan[:7]
        layers = []
        if texture:
            layers.append(picture("texture", "纸纹", (0, 0, width, height), "paper-grain",
                                  kind="texture", opacity=.38, decorative=True))
        if border:
            x, y, w, h = image_frame
            layers.append(shape("image-line", "照片边框", (x-6, y-6, w+12, h+12), accent))
        layers.append(picture("photo", "照片", image_frame, asset, crop=crop, gray=gray))
        layers.append(shape("divider", "版面分隔线", split, accent))
        if format == "calendar":
            d = plan[7]
            layers.append(date(d, accent, plan[8], font="mono-en"))
        else:
            layers.append(label("series", "系列名称", title, series, accent,
                                align=label_align, size=24))
        q_vertical = "top" if format == "excerpt" else "middle"
        layers.extend([
            quote(q, size, ink, face=face, weight=weight, minimum=25, leading=line, vertical=q_vertical),
            *credits(footer, accent, include_page=format == "excerpt", size=23),
        ])
        layouts.append(layers)
    return family(id, name, description, format, "image", face, palette, bands, layouts)


def coast():
    return image_family("coast", "沿岸", "低海平线与暖色留白", "quote", "serif",
                        ("#EAE3D1", "#32291F", "#7C402B"),
                        "wave", "LITTORAL", [
        ((0, 0, 1080, 474), (.52, .55, 1.08), (91, 559, 899, 386), 80, (91, 949, 820, 30), (91, 495, 800, 38), (91, 541, 895, 2)),
        ((0, 0, 1080, 541), (.52, .58, 1.05), (91, 651, 899, 522), 94, (91, 1207, 820, 34), (91, 574, 800, 37), (91, 625, 895, 2)),
        ((0, 0, 1080, 580), (.56, .60, 1.04), (91, 696, 899, 571), 101, (91, 1300, 820, 35), (91, 613, 800, 37), (91, 669, 895, 2)),
        ((0, 0, 1080, 827), (.63, .54, 1.1), (91, 965, 899, 724), 115, (91, 1750, 820, 35), (91, 870, 800, 38), (91, 933, 895, 3)),
        ((0, 0, 808, 1080), (.59, .52, 1.02), (942, 199, 877, 656), 106, (942, 920, 807, 38), (942, 97, 802, 42), (942, 156, 877, 2)),
    ])


def blue_negative():
    return image_family("blue-negative", "蓝晒断片", "微距植物与深蓝色域", "quote", "sans",
                        ("#111D3B", "#E4E8EC", "#A8BDDC"),
                        "algae", "CYANOTYPE", [
        ((710, 76, 292, 397), (.53, .53, 1.13), (84, 507, 912, 426), 92, (84, 953, 840, 33), (84, 98, 592, 39), (84, 450, 586, 2)),
        ((667, 85, 328, 498), (.51, .46, 1.28), (83, 636, 910, 557), 102, (84, 1223, 841, 34), (84, 112, 560, 38), (84, 543, 543, 2)),
        ((646, 85, 349, 536), (.48, .49, 1.21), (83, 694, 909, 583), 108, (84, 1319, 841, 34), (84, 113, 543, 38), (84, 577, 537, 2)),
        ((586, 109, 409, 715), (.58, .49, 1.08), (85, 903, 907, 840), 124, (85, 1773, 850, 37), (85, 122, 467, 38), (85, 771, 440, 3)),
        ((1241, 96, 555, 866), (.60, .49, 1.2), (94, 195, 1095, 628), 119, (94, 872, 900, 36), (94, 100, 1010, 43), (94, 157, 1080, 2)),
    ], bands=(1, 2, 3), weight=690, line=1.17, border=True)


def weather():
    return image_family("weather", "天气页", "云层横切面与日期版块", "calendar", "sans",
                        ("#E1DEDB", "#26282E", "#4D4864"),
                        "clouds", "", [
        ((77, 75, 926, 372), (.48, .44, 1.17), (80, 612, 915, 320), 74, (80, 948, 850, 33), (80, 80, 800, 40), (80, 587, 915, 3), (76, 461, 918, 102), 104),
        ((78, 80, 923, 488), (.53, .42, 1.13), (80, 753, 915, 436), 82, (80, 1213, 850, 35), (80, 84, 800, 40), (80, 725, 915, 3), (78, 578, 920, 123), 119),
        ((78, 84, 924, 539), (.54, .38, 1.1), (80, 817, 915, 464), 86, (80, 1301, 850, 35), (80, 88, 800, 40), (80, 786, 915, 3), (78, 634, 920, 125), 124),
        ((78, 105, 925, 736), (.48, .40, 1.1), (80, 1082, 915, 670), 93, (80, 1776, 850, 37), (80, 106, 800, 40), (80, 1044, 915, 3), (78, 857, 923, 160), 142),
        ((77, 75, 821, 925), (.51, .43, 1.1), (1022, 334, 804, 503), 87, (1022, 898, 766, 35), (1022, 90, 700, 40), (1022, 279, 804, 3), (1017, 108, 816, 130), 116),
    ], bands=(1, 2, 3), gray=.65)


def field_day():
    return image_family("field-day", "今日观测", "窄边照片与暖绿色时间栏", "calendar", "serif",
                        ("#D5D9BE", "#222B24", "#465839"),
                        "falls", "", [
        ((616, 84, 381, 457), (.44, .40, 1.2), (85, 611, 909, 314), 72, (85, 947, 845, 35), (85, 95, 500, 40), (85, 565, 910, 2), (85, 214, 497, 144), 77),
        ((603, 86, 397, 544), (.47, .44, 1.03), (85, 716, 909, 457), 83, (85, 1198, 845, 35), (85, 95, 500, 40), (85, 659, 910, 2), (85, 257, 497, 139), 79),
        ((590, 90, 414, 612), (.44, .46, 1.1), (84, 779, 910, 477), 85, (85, 1292, 845, 35), (85, 96, 500, 40), (85, 731, 910, 2), (85, 270, 480, 149), 77),
        ((0, 0, 1080, 823), (.47, .42, 1.09), (85, 1096, 910, 631), 96, (85, 1765, 845, 37), (85, 98, 500, 40), (85, 1047, 910, 2), (84, 858, 912, 162), 146),
        ((1121, 79, 714, 922), (.45, .39, 1.02), (85, 322, 951, 511), 88, (85, 864, 850, 35), (85, 93, 850, 40), (85, 266, 951, 2), (84, 104, 954, 134), 127),
    ], bands=(0, 1, 2), weight=540, gray=.21)


def border_sea():
    return image_family("border-sea", "湾区来信", "嵌入式照片与独立留言区", "postcard", "serif",
                        ("#F0E6DA", "#3A2B2B", "#9B5146"),
                        "wave", "FROM THE BAY", [
        ((76, 135, 928, 373), (.51, .50, 1.13), (75, 582, 928, 350), 70, (75, 959, 847, 34), (75, 65, 928, 38), (75, 551, 928, 2)),
        ((75, 153, 930, 481), (.53, .55, 1.1), (75, 713, 930, 478), 78, (75, 1209, 850, 35), (75, 77, 930, 40), (75, 675, 930, 2)),
        ((76, 156, 928, 539), (.51, .54, 1.09), (75, 779, 930, 477), 83, (75, 1296, 850, 35), (75, 80, 930, 40), (75, 731, 930, 2)),
        ((71, 193, 938, 767), (.58, .53, 1.0), (76, 1060, 926, 675), 92, (76, 1779, 850, 37), (76, 102, 928, 49), (76, 1008, 926, 2)),
        ((78, 146, 989, 830), (.52, .48, 1.04), (1166, 263, 664, 511), 71, (1166, 832, 656, 36), (1166, 121, 667, 39), (1166, 192, 667, 2)),
    ], bands=(0, 1, 2), border=True, label_align="right", texture=True)


def trail():
    return image_family("trail", "山间邮路", "岩壁特写与侧边寄语", "postcard", "sans",
                        ("#DDD3B4", "#263524", "#365139"),
                        "falls", "ALONG THE TRAIL", [
        ((0, 0, 501, 1080), (.48, .44, 1.05), (570, 229, 440, 630), 62, (571, 917, 430, 37), (571, 83, 425, 39), (570, 160, 437, 3)),
        ((0, 0, 492, 1350), (.44, .46, 1.02), (563, 254, 443, 820), 69, (563, 1147, 430, 36), (563, 87, 430, 39), (563, 181, 443, 3)),
        ((0, 0, 460, 1440), (.42, .44, 1.05), (537, 264, 469, 888), 72, (539, 1227, 457, 36), (539, 94, 450, 39), (539, 188, 469, 3)),
        ((0, 0, 1080, 875), (.50, .34, 1.18), (84, 1101, 906, 598), 91, (84, 1756, 840, 37), (84, 941, 840, 40), (84, 1025, 905, 3)),
        ((0, 0, 1107, 1080), (.46, .38, 1.04), (1200, 249, 629, 568), 80, (1200, 879, 610, 37), (1200, 91, 609, 42), (1200, 172, 629, 3)),
    ], bands=(1, 2, 3), weight=610, gray=.26)


def blue_margin():
    return image_family("blue-margin", "蓝边注", "植物窄幅与明确的阅读列", "excerpt", "serif",
                        ("#E3E7ED", "#212D45", "#4F607B"),
                        "algae", "PLATE / NOTES", [
        ((82, 152, 242, 805), (.41, .50, 1.18), (387, 153, 611, 660), 45, (388, 854, 590, 31), (81, 72, 911, 38), (82, 124, 916, 2)),
        ((82, 157, 244, 1052), (.44, .44, 1.3), (385, 157, 613, 859), 47, (388, 1061, 592, 34), (81, 77, 909, 38), (82, 129, 916, 2)),
        ((82, 169, 238, 1103), (.40, .47, 1.22), (381, 169, 617, 946), 49, (386, 1153, 592, 35), (81, 81, 909, 39), (82, 136, 916, 2)),
        ((83, 186, 914, 507), (.51, .37, 1.04), (83, 751, 914, 910), 57, (83, 1705, 841, 37), (83, 94, 907, 40), (83, 150, 914, 2)),
        ((84, 110, 513, 858), (.47, .49, 1.1), (706, 189, 1099, 648), 57, (706, 861, 1032, 33), (705, 102, 1099, 43), (706, 153, 1100, 2)),
    ], bands=(2, 3), weight=450, line=1.43)


def dark_room():
    return image_family("dark-room", "暗房读页", "炭色纸面、天光和长文栏", "excerpt", "sans",
                        ("#272B30", "#F0E8DE", "#BCAF9E"),
                        "clouds", "DARKROOM", [
        ((0, 0, 1080, 328), (.43, .38, 1.2), (89, 455, 901, 432), 52, (89, 913, 815, 33), (89, 352, 810, 39), (89, 414, 901, 2)),
        ((0, 0, 1080, 417), (.46, .43, 1.14), (89, 556, 902, 607), 55, (89, 1190, 815, 33), (89, 451, 810, 38), (89, 512, 901, 2)),
        ((0, 0, 1080, 449), (.48, .41, 1.07), (89, 591, 902, 655), 58, (89, 1268, 815, 35), (89, 485, 810, 38), (89, 544, 901, 2)),
        ((0, 0, 1080, 603), (.50, .43, 1.12), (89, 755, 901, 937), 63, (89, 1730, 815, 37), (89, 644, 810, 38), (89, 706, 901, 2)),
        ((1199, 0, 721, 1080), (.59, .43, 1.04), (95, 188, 994, 634), 63, (95, 858, 950, 35), (95, 86, 980, 39), (95, 147, 997, 2)),
    ], bands=(1, 2, 3), weight=440, line=1.39, gray=.9)


if __name__ == "__main__":
    OUTPUT.mkdir(parents=True, exist_ok=True)
    families = [redline, type_block, coast, blue_negative, almanac, phase, weather, field_day,
                stamp, letter_fold, border_sea, trail, chapter, index_card, blue_margin, dark_room]
    selected = [builder for builder in families if len(sys.argv) == 1 or builder.__name__ in sys.argv[1:]]
    for builder in selected:
        item = builder()
        (OUTPUT / f"{item['id']}.json").write_text(json.dumps(item, ensure_ascii=False, indent=2) + "\n", encoding="utf8")



