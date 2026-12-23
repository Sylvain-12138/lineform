# Starter library coverage

The source contains 16 original JSON families and 80 explicit layouts. Each family ships with 1:1, 4:5, 3:4, 9:16, and 16:9 layouts.

| Format | Text only | Image and text |
| --- | --- | --- |
| Quote card | 红线札记 / redline, 声量 / type-block | 沿岸 / coast, 蓝晒断片 / blue-negative |
| Calendar card | 日录 / almanac, 日相 / phase | 天气页 / weather, 今日观测 / field-day |
| Postcard | 寄出之前 / stamp, 折页来信 / letter-fold | 湾区来信 / border-sea, 山间邮路 / trail |
| Book excerpt | 阅读室 / chapter, 摘录索引 / index-card | 蓝边注 / blue-margin, 暗房读页 / dark-room |

Each number below counts authored starting points for the named language and length band. Each entry has at least six options even before measuring a passage.

| Language | Band | Sample graphemes | 1:1 | 4:5 | 3:4 | 9:16 | 16:9 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Simplified Chinese | Very short | 4 | 6 | 6 | 6 | 6 | 6 |
| Simplified Chinese | Short | 10 | 14 | 14 | 14 | 14 | 14 |
| Simplified Chinese | Medium | 33 | 16 | 16 | 16 | 16 | 16 |
| Simplified Chinese | Long | 95 | 11 | 11 | 11 | 11 | 11 |
| English | Very short | 20 | 6 | 6 | 6 | 6 | 6 |
| English | Short | 40 | 14 | 14 | 14 | 14 | 14 |
| English | Medium | 120 | 16 | 16 | 16 | 16 | 16 |
| English | Long | 263 | 11 | 11 | 11 | 11 | 11 |
| Japanese | Very short | 7 | 6 | 6 | 6 | 6 | 6 |
| Japanese | Short | 20 | 14 | 14 | 14 | 14 | 14 |
| Japanese | Medium | 47 | 16 | 16 | 16 | 16 | 16 |
| Japanese | Long | 102 | 11 | 11 | 11 | 11 | 11 |

Very short passages are strong matches for poster-like spreads and postcards with open margins. Narrow reading columns reserve their recommendations for medium and long samples. “Long” starts at the stated language threshold. The real recommendation measures the specific passage and metadata in the requested artboard before ranking. Overflow remains visible in the editor and must be resolved before raster export.

## Visual verification

Four Chromium contact sheets exercised every family at each of the five ratios using representative original passages. Inspection included manually broken long passages and their final lines, English word wrapping, Han and kana rendering, optional source and page treatment, sparse short compositions, and the transition between lateral and stacked crops. The check surfaced one date and orbit collision on 日相. The orbit now sits above the portrait date. Visible museum mat edges were cropped from the waterfall and cyanotype resources.

The five authored plans for each family can be regenerated with `python docs/library-authoring.py`. The browser reads the resulting JSON, so Python is unnecessary at runtime.

Complete CJK variable fonts are bundled by locale rather than service-side subsets. Glyph coverage measured directly from the redistributed files is 30,890 for Noto Sans SC, 30,928 for Noto Serif SC, 16,732 for Noto Sans JP, and 16,726 for Noto Serif JP. Canvas loads faces as required for the current language, templates, and fallback scripts.
