import { calendarComponent, calendarLayout, type CalendarLayout } from './calendarArtwork';
import { dimensions, type CalendarState, type Geometry, type Ratio, type SceneObject,
  type TemplateId, type TextObject } from './model';
import { roleInk } from './palettes';
import type { TextFlow } from './typography';

export const templates = [
  { id: 'typographic-poster', name: '文字海报', isCalendar: false },
  { id: 'tear-off-calendar', name: '撕页日历', isCalendar: true },
  { id: 'month-index', name: '月历索引', isCalendar: true },
  { id: 'vertical-day-slip', name: '竖排日签', isCalendar: true },
  { id: 'book-page-sidebar', name: '书页侧栏', isCalendar: true },
] as const;

type WritingMode = TextObject['writingMode'];
type Rect = readonly [left: number, top: number, right: number, bottom: number];

const quoteGraphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const latin = /\p{Script=Latin}/u;

function passageForm(text: string): 'ja' | 'cjk' | 'latin' {
  let eastern = 0;
  let western = 0;
  for (const character of text) {
    if (cjk.test(character)) eastern++;
    if (latin.test(character)) western++;
  }
  if (!eastern || western > eastern * 2) return 'latin';
  return kana.test(text) ? 'ja' : 'cjk';
}

const hardBreaks = /\r\n|[\r\n\u2028\u2029]/u;

export function quotationFlow(id: TemplateId, object: TextObject, quotePartCount: number): TextFlow | undefined {
  if (object.binding?.kind !== 'quote' || quotePartCount !== 1 || object.align !== 'left') return undefined;
  if (id === 'vertical-day-slip' && object.writingMode === 'vertical') return { verticalOffset: [0, .105, .31] };
  const parts = object.text.split(hardBreaks);
  if (parts.some((part) => !part.trim())) return undefined;
  if (id === 'tear-off-calendar') {
    if (parts.length === 2) return { horizontalIndent: [0, 0.267] };
    if (parts.length === 4) return { horizontalIndent: [0, 0, 0.081, 0.081], horizontalGap: [0, 0, 0.074] };
  }
  if (id === 'month-index' && parts.length >= 2 && parts.length <= 4) return { horizontalIndent: [0, 0.07, 0.20, 0.24] };
  if (id === 'book-page-sidebar' && parts.length === 2 && parts.every((part) => part.length <= 34)) {
    return { horizontalIndent: [0, 0.26], horizontalGap: [0, 0.10] };
  }
  return undefined;
}

const poster = {
  '1:1': { margin: 0.07, header: 0.075, reading: [0.07, 0.15, 0.93, 0.851], footer: 0.901, title: 0.952 },
  '4:5': { margin: 0.07, header: 0.062, reading: [0.07, 0.13, 0.93, 0.87], footer: 0.905, title: 0.954 },
  '3:4': { margin: 0.07, header: 0.061, reading: [0.07, 0.125, 0.93, 0.874], footer: 0.911, title: 0.957 },
  '9:16': { margin: 0.078, header: 0.052, reading: [0.078, 0.105, 0.922, 0.893], footer: 0.926, title: 0.964 },
  '16:9': { margin: 0.063, header: 0.08, reading: [0.063, 0.157, 0.937, 0.831], footer: 0.887, title: 0.946 },
} as const satisfies Record<Ratio, { margin: number; header: number; reading: Rect; footer: number; title: number }>;

const artworkFonts = {
  sans: 'oswald-bold', condensed: 'barlow-condensed-black', serif: 'eb-garamond-regular', italic: 'newsreader-72pt-italic',
  light: 'source-han-serif-sc-light', heavy: 'source-han-serif-sc-heavy', japanese: 'noto-serif-jp-regular',
  japaneseBlack: 'noto-serif-jp-black',
} as const;

function box(id: string, name: string, frame: Geometry, text: string, font: string, size: number): TextObject {
  return {
    ...frame, id, name, text, kind: 'text', visible: true, locked: false, opacity: 1,
    style: { font, size, tracking: 0, color: roleInk('text') },
    minSize: 24, autoFit: false, align: 'left', vertical: 'top', lineHeight: 1.22, writingMode: 'horizontal',
  };
}

function pixels([left, top, right, bottom]: Rect, width: number, height: number): Geometry {
  return { x: left * width, y: top * height, w: (right - left) * width, h: (bottom - top) * height, rotation: 0 };
}

function posterLabel(id: string, label: string, value: string, frame: Geometry, size: number, align: 'left' | 'right'): TextObject {
  const object = box(id, label, frame, value, artworkFonts.sans, size);
  return { ...object, authored: 'typographic-poster', align, baselineAnchor: 0.78, minSize: 1,
    style: { ...object.style, tracking: size * 0.1 } };
}

function posterHeadAndRule(ratio: Ratio, width: number, height: number): SceneObject[] {
  const data = poster[ratio];
  const size = ratio === '16:9' ? 23 : 21;
  const labelHeight = size * 1.52;
  const labelY = data.header * height - labelHeight * 0.78;
  const frame = { y: labelY, w: width * 0.409, h: labelHeight, rotation: 0 };
  const left = data.margin * width;
  const right = width - left;
  const reading = posterLabel('reading-notes', '刊头', 'READING NOTES', { ...frame, x: left }, size, 'left');
  const index = posterLabel('poster-index', '索引', '01 / PERSUASION', { ...frame, x: right - frame.w }, size, 'right');
  return [reading, index, {
    id: 'footer-rule', name: '页脚细线', authored: 'typographic-poster', kind: 'line', variant: 'straight', weight: 'fine',
    x: left - 0.5, y: data.footer * height - 0.5, w: right - left + 1, h: 1,
    rotation: 0, visible: true, opacity: 1, locked: false, strokeWidth: 1, color: roleInk('text'),
  }];
}

function quotation(id: TemplateId, ratio: Ratio, reading: Geometry, text: string, writingMode: WritingMode): TextObject {
  const form = passageForm(text);
  const count = Array.from(quoteGraphemes.segment(text)).filter(({ segment }) => /\S/u.test(segment)).length;
  const isLatin = form === 'latin';
  const hasManualBreaks = /[\r\n\u2028\u2029]/u.test(text);
  const display = id === 'typographic-poster' && count <= (isLatin ? 22 : 12);
  const font = isLatin ? (display ? artworkFonts.condensed : artworkFonts.serif)
    : form === 'ja' ? (display ? artworkFonts.japaneseBlack : artworkFonts.japanese)
      : display ? artworkFonts.heavy : artworkFonts.light;

  let size: number;
  if (id === 'typographic-poster') {
    size = isLatin ? (display ? 170 : count < 70 ? 105 : 76)
      : count < 8 ? 158 : count < 24 ? 112 : count < 64 ? 82 : 67;
  } else if (writingMode === 'vertical') {
    size = count < 15 ? 85 : count < 36 ? 76 : count < 64 ? 68 : 58;
    const paragraphs = text.split(hardBreaks);
    const longest = Math.max(...paragraphs.map((paragraph) => Array.from(quoteGraphemes.segment(paragraph)).length));
    if (paragraphs.length > 1 && paragraphs.length <= 3 && longest <= 19) {
      size = Math.min(size, Math.max(54, Math.floor(reading.h / longest - 3)));
    }
  } else if (id === 'tear-off-calendar' || id === 'month-index') {
    size = count < (isLatin ? 60 : 17) ? 88 : count < (isLatin ? 110 : 37) ? 69 : 58;
  } else {
    size = count < (isLatin ? 36 : 13) ? 102 : count < (isLatin ? 96 : 34) ? 77 : 59;
  }

  if (ratio === '16:9') size = Math.round(size * (id === 'typographic-poster' ? 1.12 : 0.97));
  if (ratio === '9:16' && id === 'typographic-poster') size = Math.round(size * 1.07);
  const object = box('quote', '引文', reading, text, font, size);
  return {
    ...object, binding: { kind: 'quote', partId: 'quote' }, writingMode,
    vertical: writingMode === 'vertical' || id === 'book-page-sidebar' || count > 85 ? 'top' : 'middle',
    lineHeight: writingMode === 'vertical' ? (ratio === '16:9' ? 1.94 : 2.05) : hasManualBreaks ? 1.25 : 1.19,
    style: { ...object.style, tracking: writingMode === 'vertical' ? 3 : isLatin ? 0 : 1.2 },
  };
}

function workTitle(id: TemplateId, layout: CalendarLayout['title'], width: number, height: number, value: string): TextObject {
  const form = passageForm(value);
  const size = id === 'typographic-poster' ? 30 : id === 'vertical-day-slip' ? 39 : id === 'month-index' ? 38
    : id === 'tear-off-calendar' ? 36 : 34;
  const font = form === 'ja' ? artworkFonts.japanese : form === 'cjk' ? artworkFonts.light : artworkFonts.italic;
  const h = Math.max(44, size * 1.43);
  const descenderRoom = size * 0.32 + 2;
  const frame: Geometry = {
    x: layout.left * width, w: (layout.right - layout.left) * width,
    y: layout.baseline * height - h + descenderRoom, h, rotation: 0,
  };
  return {
    ...box('title', '作品名', frame, value, font, size),
    binding: { kind: 'title' }, align: layout.align, vertical: 'bottom', minSize: 17, lineHeight: 1.07,
    baselineAnchor: 1 - descenderRoom / h,
    style: { font, size, tracking: form === 'latin' ? 0 : 0.75, color: roleInk('text') },
  };
}

function watermark(layout: CalendarLayout['watermark'], ratio: Ratio, width: number, height: number): TextObject {
  const h = ratio === '16:9' ? 37 : 34;
  const w = h * 3.12;
  const baselineAnchor = 0.786;
  const frame = { x: layout.x * width - (layout.align === 'right' ? w : 0), y: layout.baseline * height - h * baselineAnchor,
    w, h, rotation: 0 };
  const object = box('watermark', '水印', frame, 'LineForm', artworkFonts.sans, h * 0.76);
  return {
    ...object, protection: 'watermark', locked: true, align: layout.align, baselineAnchor,
    style: { ...object.style, tracking: h * 0.024 }, autoFit: false,
  };
}

export interface AuthoredTemplate {
  objects: SceneObject[];
  reading: Geometry;
  writingMode: WritingMode;
}

export function authorTemplate(id: TemplateId, ratio: Ratio, calendar: CalendarState | undefined, quote: string, title: string): AuthoredTemplate {
  const [width, height] = dimensions[ratio];
  const writingMode = id === 'vertical-day-slip' && passageForm(quote) !== 'latin' ? 'vertical' : 'horizontal';
  let source: Rect;
  let titleLayout: CalendarLayout['title'];
  let watermarkLayout: CalendarLayout['watermark'];
  let furniture: SceneObject[];

  if (id === 'typographic-poster') {
    const profile = poster[ratio];
    source = profile.reading;
    titleLayout = { left: profile.margin, right: 1 - profile.margin - Math.max(.127, 132 / width), baseline: profile.title, align: 'left' };
    watermarkLayout = { x: 1 - profile.margin, baseline: profile.title, align: 'right' };
    furniture = posterHeadAndRule(ratio, width, height);
  } else {
    const profile = calendarLayout(id, ratio, calendar?.edge);
    source = profile.reading;
    if (id === 'vertical-day-slip') {
      source = writingMode === 'vertical'
        ? [source[0], source[1], 0.899, source[3]]
        : [source[0] + 0.014, source[1] + 0.065, source[2], source[3] - 0.009];
    }
    titleLayout = profile.title;
    watermarkLayout = profile.watermark;
    const date = calendar && calendarComponent(id, ratio, calendar);
    furniture = date ? [date] : [];
  }

  const reading = pixels(source, width, height);
  return {
    reading, writingMode,
    objects: [...furniture, quotation(id, ratio, reading, quote, writingMode), workTitle(id, titleLayout, width, height, title),
      watermark(watermarkLayout, ratio, width, height)],
  };
}
