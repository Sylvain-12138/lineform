import { civilDate, type CivilDate, weekdays } from './calendar';
import { frameBounds, type Box } from './guides';
import { dimensions, type CalendarInks, type CalendarState, type ColorGroup, type ComponentObject, type Ink, type LineObject,
  type Ratio, type RectObject, type SceneObject, type TemplateId, type TextObject } from './model';
import { roleInk } from './palettes';

type CalendarTemplateId = Exclude<TemplateId, 'typographic-poster'>;
type Rect = readonly [left: number, top: number, right: number, bottom: number];
type Rule = readonly [left: number, right: number, at: number];

export interface CalendarLayout {
  group: Rect;
  reading: Rect;
  title: { left: number; right: number; baseline: number; align: 'left' | 'right' };
  watermark: { x: number; baseline: number; align: 'left' | 'right' };
  footer: Rule[];
}

const tearOff = {
  '1:1': { header: 0.107, inset: 0.138, top: 0.166, bottom: 0.488, split: 0.535, field: 0.574, end: 0.856 },
  '4:5': { header: 0.095, inset: 0.120, top: 0.150, bottom: 0.480, split: 0.520, field: 0.550, end: 0.860 },
  '3:4': { header: 0.089, inset: 0.113, top: 0.145, bottom: 0.456, split: 0.505, field: 0.538, end: 0.866 },
  '9:16': { header: 0.075, inset: 0.098, top: 0.127, bottom: 0.366, split: 0.426, field: 0.463, end: 0.874 },
} as const;

const monthIndex = {
  '1:1': { header: 0.084, inset: 0.113, top: 0.154, day: 0.370, weekday: 0.417, bottom: 0.442, split: 0.477, field: 0.533, end: 0.840 },
  '4:5': { header: 0.073, inset: 0.100, top: 0.151, day: 0.360, weekday: 0.410, bottom: 0.421, split: 0.460, field: 0.520, end: 0.850 },
  '3:4': { header: 0.069, inset: 0.096, top: 0.147, day: 0.346, weekday: 0.395, bottom: 0.411, split: 0.448, field: 0.505, end: 0.862 },
  '9:16': { header: 0.060, inset: 0.086, top: 0.115, day: 0.280, weekday: 0.322, bottom: 0.333, split: 0.377, field: 0.423, end: 0.868 },
} as const;

const verticalRail = { '1:1': 0.31, '4:5': 0.31, '3:4': 0.30, '9:16': 0.29, '16:9': 0.22 } as const;
const bookRail = { '1:1': 0.23, '4:5': 0.22, '3:4': 0.22, '9:16': 0.23, '16:9': 0.17 } as const;

export function calendarLayout(id: CalendarTemplateId, ratio: Ratio, edge: CalendarState['edge'] = 'left'): CalendarLayout {
  if (id === 'tear-off-calendar' || id === 'month-index') {
    const tear = id === 'tear-off-calendar';
    const titleBaseline = tear ? 0.955 : 0.935;
    const title = { left: 0.32, right: 0.93, baseline: titleBaseline, align: 'right' } as const;
    const watermark = { x: 0.07, baseline: tear ? titleBaseline : 0.963, align: 'left' } as const;
    const footer: Rule[] = [tear ? [0.07, 0.93, 0.905] : [0.07, 0.26, 0.92]];
    if (ratio === '16:9') {
      return {
        group: [0.065, 0.076, 0.485, 0.875], reading: [0.53, tear ? 0.16 : 0.18, 0.93, 0.843],
        title: { ...title, left: 0.53, baseline: 0.954 }, watermark: { ...watermark, baseline: 0.954 },
        footer: [[0.07, 0.445, 0.904], [0.53, 0.93, 0.904]],
      };
    }
    const profile = (tear ? tearOff : monthIndex)[ratio];
    return {
      group: [0.06, 0.034, 0.94, profile.split + 0.006], reading: [0.07, profile.field, 0.93, profile.end],
      title, watermark, footer,
    };
  }

  if (id === 'vertical-day-slip') {
    const rail = verticalRail[ratio];
    const inset = rail + (ratio === '16:9' ? 0.069 : 0.061);
    return {
      group: [0, 0, rail, 1], reading: [inset, ratio === '9:16' ? 0.086 : 0.1, 0.925, 0.843],
      title: { left: inset + 0.17, right: 0.94, baseline: 0.94, align: 'right' },
      watermark: { x: inset, baseline: 0.94, align: 'left' },
      footer: [[rail * 0.15, rail * 0.88, 0.88], [inset, 0.94, 0.88]],
    };
  }

  const rail = bookRail[ratio];
  const start = edge === 'right' ? 1 - rail : 0;
  const mainLeft = edge === 'right' ? 0.06 : rail + 0.06;
  const mainRight = edge === 'right' ? start - 0.06 : 0.94;
  return {
    group: [start, 0, start + rail, 1],
    reading: [mainLeft, ratio === '16:9' ? 0.135 : 0.12, mainRight, ratio === '9:16' ? 0.857 : 0.82],
    title: {
      left: edge === 'right' ? mainLeft : mainLeft + 0.17,
      right: edge === 'right' ? mainRight - 0.17 : mainRight,
      align: edge === 'right' ? 'left' : 'right', baseline: 0.95,
    },
    watermark: edge === 'right'
      ? { x: mainRight, baseline: 0.95, align: 'right' }
      : { x: mainLeft, baseline: 0.95, align: 'left' },
    footer: [[start + rail * 0.14, start + rail * 0.86, 0.91], [mainLeft, mainRight, 0.91]],
  };
}

const condensed = 'oswald-bold';
const heavyCondensed = 'barlow-condensed-black';
const serif = 'eb-garamond-regular';
const chinese = 'source-han-serif-sc-light';

type Align = TextObject['align'];
type GlyphBounds = readonly [advance: number, left: number, bottom: number, right: number, top: number];

// Bounds in ems for the numeral and weekday glyphs used in the centered date furniture.
const barlowDigits: readonly GlyphBounds[] = [
  [.459, .016, -.012, .443, .712], [.303, .008, .000, .283, .700], [.463, .014, .000, .453, .708],
  [.454, .014, -.008, .437, .700], [.530, .008, .000, .522, .700], [.459, .017, -.008, .445, .700],
  [.460, .017, -.008, .446, .708], [.435, .006, .000, .429, .700], [.452, .016, -.008, .436, .715],
  [.456, .010, -.008, .439, .708],
];
const garamondDigits: readonly GlyphBounds[] = [
  [.48, .045, -.014, .455, .630], [.48, .092, -.003, .418, .637], [.48, .032, -.003, .471, .630],
  [.48, .050, -.038, .439, .630], [.48, .019, -.003, .482, .642], [.48, .072, -.038, .420, .627],
  [.48, .047, -.016, .457, .642], [.48, .036, -.032, .485, .626], [.48, .065, -.014, .439, .630],
  [.48, .053, -.031, .463, .629],
];
const weekdayGlyphs: Record<string, GlyphBounds> = {
  星: [1, .045, -.051, .956, .813], 期: [1, .035, -.075, .961, .824], 一: [1, .051, .400, .956, .509],
  二: [1, .051, .068, .953, .717], 三: [1, .043, .004, .966, .779], 四: [1, .104, -.073, .938, .785],
  五: [1, .040, -.012, .961, .783], 六: [1, .047, -.054, .951, .830], 日: [1, .206, -.067, .840, .777],
};

function opticalSize(value: string, font: string, size: number, tracking: number) {
  let x = 0;
  let top = -Infinity;
  let bottom = Infinity;
  let left = Infinity;
  let right = -Infinity;
  for (const character of value) {
    const digits = font === heavyCondensed ? barlowDigits : garamondDigits;
    const [advance, xMin, yMin, xMax, yMax] = (font === chinese ? weekdayGlyphs[character] : digits[Number(character)])
      ?? [1, 0, -.22, 1, .78];
    // Match the outward rounding of Canvas text bounds for the supported static faces.
    top = Math.max(top, Math.ceil(yMax * 64) / 64 * size);
    bottom = Math.min(bottom, Math.floor(yMin * 64) / 64 * size);
    left = Math.min(left, x + xMin * size);
    right = Math.max(right, x + xMax * size);
    x += advance * size + tracking;
  }
  return { width: right - left, height: top - bottom, centerOffset: (top + bottom) / 2 };
}

function sceneDesign(authored: CalendarTemplateId, ratio: Ratio) {
  const [width, height] = dimensions[ratio];
  const x = (part: number) => part * width;
  const y = (part: number) => part * height;
  const scale = Math.min(width, height) / 1080;
  const layer = (id: string, name: string) => ({ id, name, authored, visible: true, locked: false, opacity: 1, rotation: 0 });

  function stroke(id: string, name: string, left: number, top: number, right: number, bottom: number,
    color: Ink, weight = 1, pattern?: [number, number]): LineObject {
    const dx = x(right - left);
    const dy = y(bottom - top);
    const strokeWidth = weight * scale;
    const w = Math.hypot(dx, dy) + strokeWidth;
    const h = Math.max(strokeWidth, 1);
    return {
      ...layer(id, name), kind: 'line', variant: pattern ? 'dashed' : 'straight',
      weight: weight >= 1.5 ? 'regular' : 'fine', strokeWidth,
      ...(pattern ? { dash: [pattern[0] * scale, pattern[1] * scale] } : {}),
      color, x: x((left + right) / 2) - w / 2, y: y((top + bottom) / 2) - h / 2, w, h,
      rotation: Math.atan2(dy, dx) * 180 / Math.PI,
    };
  }

  function text(id: string, name: string, value: string, font: string, size: number, tracking: number, color: Ink,
    left: number, top: number, w: number, h: number, baseline: number, align: Align,
    dateBinding: boolean, contrastWith?: string): TextObject {
    return {
      ...layer(id, name), kind: 'text', x: left, y: top, w, h, text: value, align,
      style: { font, size, tracking, color }, baselineAnchor: (baseline - top) / h,
      dateBinding: dateBinding || undefined, contrastWith,
      vertical: 'top', writingMode: 'horizontal', autoFit: false, minSize: 1, lineHeight: 1.08,
    };
  }

  function label(id: string, name: string, value: string, font: string, size: number, at: number, baseline: number,
    available: number, color: Ink, align: Align = 'left', tracking = 0, dateBinding = false, contrastWith?: string) {
    size *= scale;
    const w = x(available);
    const h = size * 1.51;
    const left = x(at) - (align === 'right' ? w : align === 'center' ? w / 2 : 0);
    return text(id, name, value, font, size, tracking * scale, color, left, y(baseline) - size * 1.1,
      w, h, y(baseline), align, dateBinding, contrastWith);
  }

  function ink(id: string, name: string, value: string, font: string, size: number, left: number, top: number, right: number,
    bottom: number, color: Ink, align: Align = 'center', tracking = 0, dateBinding = false, contrastWith?: string) {
    const w = x(right - left);
    const contentHeight = y(bottom - top);
    const metrics = opticalSize(value, font, size * scale, tracking * scale);
    const factor = Math.min(1, w / metrics.width, contentHeight / metrics.height) * scale;
    const baseline = y(top) + contentHeight / 2 + metrics.centerOffset * factor / scale;
    // A small frame allowance absorbs differences in hinting while keeping the authored ink position.
    const allowance = Math.max(4, size * factor * 0.018);
    const boxTop = y(top) - allowance;
    const boxWidth = w + 2 * allowance;
    const boxLeft = x(left) - (align === 'right' ? 2 * allowance : align === 'center' ? allowance : 0);
    return text(id, name, value, font, size * factor, tracking * factor, color, boxLeft, boxTop, boxWidth, contentHeight + 2 * allowance,
      baseline, align, dateBinding, contrastWith);
  }

  function rect(id: string, name: string, left: number, top: number, w: number, h: number, fill: Ink, radius = 0): RectObject {
    return { ...layer(id, name), kind: 'rect', x: left, y: top, w, h, fill, radius };
  }

  function pill(id: string, name: string, centerX: number, centerY: number, w: number, h: number, color: Ink) {
    return rect(id, name, x(centerX) - w / 2, y(centerY) - h / 2, w, h, color, h / 2);
  }

  function component(id: string, name: string, nodes: SceneObject[], colorGroups: ColorGroup[] = []): ComponentObject {
    const bounds = nodes.filter((node) => node.visible).map(frameBounds).reduce<Box>((box, leaf) => ({
      left: Math.min(box.left, leaf.left), top: Math.min(box.top, leaf.top),
      right: Math.max(box.right, leaf.right), bottom: Math.max(box.bottom, leaf.bottom),
    }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
    return {
      ...layer(id, name), kind: 'component', scale: 1, colorGroups,
      x: bounds.left, y: bounds.top, w: bounds.right - bounds.left, h: bounds.bottom - bounds.top,
      children: nodes.map((node) => ({ ...node, x: node.x - bounds.left, y: node.y - bounds.top })),
    };
  }

  return { x, y, scale, stroke, label, ink, rect, pill, component };
}

type Design = ReturnType<typeof sceneDesign>;
interface CalendarColors extends CalendarInks { inverse: Ink; boardForeground: Ink; rail?: string }

const members = (ids: string[], channel: 'ink' | 'fill' = 'ink'): ColorGroup['members'] => ids.map((id) => ({ id, channel }));

function tearOffObjects(design: Design, ratio: Ratio, date: CivilDate, colors: CalendarColors): SceneObject[] {
  const { stroke, label, ink, pill, scale, component } = design;
  const { foreground, accent, inverse } = colors;
  const wide = ratio === '16:9';
  const field = wide ? { header: .15, inset: .199, top: .265, bottom: .757, split: .482 } : tearOff[ratio];
  const edge = wide ? 0.445 : 0.93;
  const separation = wide ? 0.379 : 0.80;
  const weekdayCenter = wide ? 0.414 : 0.875;
  const marker = 'date-weekday-marker';
  const length = field.bottom - field.top;
  const heading = field.top + length * 0.062;
  const first = field.top + length * 0.207;
  const increment = length * 0.123;
  const weekdaySize = ratio === '1:1' ? 21 : 25;
  const days = weekdays.map((value, index) => {
    const center = first + increment * index;
    const active = index === date.weekday;
    return ink('date-weekday-' + index, '星期' + value, value, chinese, weekdaySize, weekdayCenter - 0.03, center - 0.013,
      weekdayCenter + 0.03, center + 0.013, active ? inverse : foreground, 'center', 0, false, active ? marker : undefined);
  });
  const list = component('date-weekday-list', '星期列表', [
    ink('date-weekday-heading', '星期标题', '星期', chinese, weekdaySize, weekdayCenter - 0.035, heading - 0.014,
      weekdayCenter + 0.035, heading + 0.014, foreground),
    pill(marker, '选中星期胶囊', weekdayCenter, first + increment * date.weekday, 61 * scale, 36 * scale, accent),
    ...days,
  ]);

  return [
    label('date-month-en', '月份', date.monthEnglish, condensed, wide ? 77 : 80, 0.07, field.header, wide ? 0.29 : 0.63,
      foreground, 'left', 0.4, true),
    label('date-year', '年份', date.yearLabel, condensed, 43, edge, field.header - 0.002, wide ? 0.072 : 0.17,
      foreground, 'right', 1.1, true),
    stroke('date-header-rule', '刊头细线', 0.07, field.inset, edge, field.inset, foreground),
    ink('date-day', '日号', date.dayLabel, heavyCondensed, wide ? 835 : 905, 0.061, field.top, separation - 0.043,
      field.bottom, accent, 'left', -19, true),
    stroke('date-weekday-divider', '星期分隔线', separation, field.top + length * 0.03, separation, field.bottom - length * 0.015, foreground),
    list,
    wide
      ? stroke('date-perforation', '撕线', field.split, 0.105, field.split, 0.862, foreground, 1, [5, 7])
      : stroke('date-perforation', '撕线', 0.07, field.split, 0.93, field.split, foreground, 1, [5, 7]),
  ];
}

function monthIndexObjects(design: Design, ratio: Ratio, date: CivilDate, colors: CalendarColors): SceneObject[] {
  const { x, y, scale, stroke, label, ink, pill, component } = design;
  const { foreground, accent, inverse } = colors;
  const wide = ratio === '16:9';
  const edge = wide ? 0.451 : 0.93;
  const field = wide
    ? { header: .153, inset: .205, top: .27, day: .635, weekday: .704, bottom: .739, split: .49 }
    : monthIndex[ratio];
  const englishStart = 0.073 + (date.monthChinese.length * 36 + 20) / x(1);
  const gridStart = wide ? 0.24 : 0.54;
  const columnWidth = (edge - gridStart) / 7;
  const height = field.bottom - field.top;
  const header = field.top + height * 0.12;
  const rowHeight = (field.bottom - header) / date.rows;
  const marker = 'date-grid-marker';

  const headers = weekdays.map((value, col) => {
    const left = gridStart + col * columnWidth;
    return ink('date-grid-weekday-' + col, '星期' + value, value, chinese, wide ? 25 : 21, left, field.top, left + columnWidth,
      header - height * 0.018, foreground);
  });
  const dayCell = (day: number) => {
    const index = date.firstWeekday + Math.min(day, date.days) - 1;
    return { left: gridStart + (index % 7) * columnWidth, top: header + Math.floor(index / 7) * rowHeight };
  };
  const cells = Array.from({ length: 31 }, (_, index) => {
    const day = index + 1;
    const { left, top } = dayCell(day);
    const selected = day === date.day;
    const cell = ink('date-grid-day-' + day, day + ' 日', String(day), serif, wide ? 33 : 30, left, top + rowHeight * 0.14,
      left + columnWidth, top + rowHeight * 0.86, selected ? inverse : foreground, 'center', 0, false, selected ? marker : undefined);
    return { ...cell, visible: day <= date.days };
  });
  const selected = dayCell(date.day);
  const diameter = Math.min(x(columnWidth) * 0.74, y(rowHeight) * 0.86, 38 * scale);
  const grid = component('date-month-grid', '月历表', [
    ...headers, stroke('date-grid-rule', '月历表细线', gridStart, header, edge, header, foreground),
    pill(marker, '选中日号圆点', selected.left + columnWidth / 2, selected.top + rowHeight / 2, diameter, diameter, accent),
    ...cells,
  ]);

  return [
    label('date-month-cn', '中文月份', date.monthChinese, chinese, 36, 0.07, field.header, 0.16, foreground, 'left', 0, true),
    label('date-month-en', '英文月份', '/  ' + date.monthEnglish, condensed, 28, englishStart, field.header, wide ? 0.215 : 0.39,
      foreground, 'left', 1.2, true),
    label('date-year', '年份', date.yearLabel, condensed, 36, edge, field.header, wide ? 0.078 : 0.17, foreground, 'right', 1.0, true),
    stroke('date-header-rule', '刊头细线', 0.07, field.inset, edge, field.inset, foreground),
    ink('date-day', '日号', date.dayLabel, serif, wide ? 680 : 610, 0.059, field.top, wide ? 0.225 : 0.465, field.day,
      accent, 'left', -17, true),
    label('date-weekday', '星期', date.weekdayLabel, chinese, wide ? 33 : 30, wide ? 0.072 : 0.08, field.weekday,
      0.13, foreground, 'left', 0, true),
    grid,
    wide
      ? stroke('date-field-divider', '正文分隔线', field.split, 0.105, field.split, 0.862, foreground)
      : stroke('date-field-divider', '正文分隔线', 0.07, field.split, 0.93, field.split, foreground),
  ];
}

function verticalRailObjects(design: Design, ratio: Ratio, date: CivilDate, colors: CalendarColors): SceneObject[] {
  const { stroke, label, ink, component } = design;
  const { foreground, accent, rail: backing } = colors;
  const rail = verticalRail[ratio];
  const left = rail * 0.15;
  const right = rail * 0.9;
  const scaleTop = ratio === '9:16' ? 0.184 : 0.2;
  const scaleBottom = ratio === '16:9' ? 0.8 : 0.81;
  const step = (scaleBottom - scaleTop) / (date.days - 1);
  const activeTick = scaleTop + (date.day - 1) * step;
  const radius = ratio === '9:16' ? 0.042 : ratio === '1:1' || ratio === '16:9' ? 0.064 : 0.06;
  const ticks = Array.from({ length: 31 }, (_, index) => {
    const day = index + 1;
    const selected = day === date.day;
    const long = day === 1 || day === date.days || day % 5 === 0;
    const length = rail * (selected ? 0.18 : long ? 0.106 : 0.061);
    const at = scaleTop + (Math.min(day, date.days) - 1) * step;
    const tick = stroke('date-tick-' + day, day + ' 日刻度', right - length, at, right, at,
      selected ? accent : foreground, selected ? 2.2 : long ? 1.3 : 0.8);
    return { ...tick, visible: day <= date.days, contrastWith: backing };
  });

  return [
    label('date-year', '年份', date.yearLabel, serif, 46, left, 0.073, rail * 0.7, foreground, 'left', 1.2, true, backing),
    { ...stroke('date-header-rule', '刊头细线', left, 0.1, rail * 0.88, 0.1, foreground), contrastWith: backing },
    label('date-month-cn', '月份', date.monthChinese, chinese, 44, left, 0.16, rail * 0.70, foreground, 'left', 0, true, backing),
    component('date-ticks', '日号刻度', ticks),
    ink('date-day', '日号', date.dayLabel, serif, ratio === '16:9' ? 218 : 204, left, activeTick - radius, rail * 0.657,
      activeTick + radius, accent, 'left', -4, true, backing),
    label('date-weekday', '星期', date.weekdayLabel, chinese, 33, left, 0.943, rail * 0.7, foreground, 'left', 0, true, backing),
  ];
}

function bookRailObjects(design: Design, state: CalendarState, ratio: Ratio, date: CivilDate, colors: CalendarColors): SceneObject[] {
  const { stroke, label, ink } = design;
  const { foreground, accent, rail: backing } = colors;
  const rail = bookRail[ratio];
  const left = (state.edge === 'right' ? 1 - rail : 0) + rail * 0.14;
  const right = left + rail * 0.72;
  const dayBottom = ratio === '9:16' ? 0.263 : 0.28;
  return [
    label('date-year', '年份', date.yearLabel, serif, 43, left, 0.08, rail * 0.72, foreground, 'left', 1.25, true, backing),
    { ...stroke('date-header-rule', '刊头细线', left, 0.105, right, 0.105, foreground), contrastWith: backing },
    label('date-month-cn', '月份', date.monthChinese, chinese, 34, left, 0.16, rail * 0.72, foreground, 'left', 0, true, backing),
    ink('date-day', '日号', date.dayLabel, serif, ratio === '16:9' ? 202 : 182, left, 0.179, right, dayBottom,
      accent, 'center', -4, true, backing),
    label('date-weekday', '星期', date.weekdayLabel, chinese, 29, left, dayBottom + 0.048, rail * 0.72,
      foreground, 'left', 0, true, backing),
  ];
}

export function calendarComponent(id: CalendarTemplateId, ratio: Ratio, state: CalendarState, oldInks?: CalendarInks): ComponentObject | undefined {
  const date = civilDate(state.date);
  if (!date) return undefined;
  const layout = calendarLayout(id, ratio, state.edge);
  const reversed = id === 'vertical-day-slip' || id === 'book-page-sidebar';
  const rail = reversed ? 'date-rail' : undefined;
  const colors: CalendarColors = {
    foreground: oldInks?.foreground ?? roleInk(reversed ? 'background' : 'text'),
    accent: oldInks?.accent ?? roleInk('emphasis'),
    ground: oldInks?.ground ?? roleInk(reversed ? 'text' : 'background'),
    inverse: oldInks?.ground ?? roleInk('background'),
    boardForeground: reversed ? roleInk('text') : oldInks?.foreground ?? roleInk('text'),
    rail,
  };
  const design = sceneDesign(id, ratio);
  const content = id === 'tear-off-calendar' ? tearOffObjects(design, ratio, date, colors)
    : id === 'month-index' ? monthIndexObjects(design, ratio, date, colors)
      : id === 'vertical-day-slip' ? verticalRailObjects(design, ratio, date, colors) : bookRailObjects(design, state, ratio, date, colors);
  const [left, top, right, bottom] = layout.group;
  const railLayers = rail
    ? [design.rect(rail, '日期栏底色', design.x(left), design.y(top), design.x(right - left), design.y(bottom - top), colors.ground)]
    : [];
  const footer = layout.footer.map(([from, to, at], index) => {
    const onRail = index === 0 && reversed;
    return {
      ...design.stroke('date-footer-rule-' + index, onRail ? '日期栏页脚细线' : '正文页脚细线',
        from, at, to, at, onRail ? colors.foreground : colors.boardForeground),
      contrastWith: onRail ? rail : undefined,
    };
  });

  const colorGroups: ColorGroup[] = id === 'tear-off-calendar' ? [
    {
      id: 'date-lettering', name: '日历字与线', ink: colors.foreground,
      members: members(['date-month-en', 'date-year', 'date-header-rule', 'date-weekday-divider', 'date-perforation',
        ...footer.map((part) => part.id)]),
    },
    {
      id: 'date-marker', name: '日期标记', ink: colors.accent,
      members: [...members(['date-day']), ...members(['date-weekday-marker'], 'fill')],
    },
  ] : [];

  return design.component('calendar', '日期组件', [...railLayers, ...content, ...footer], colorGroups);
}
