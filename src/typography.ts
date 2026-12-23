import type { TextObject } from './model';
import type { Box } from './guides';
import {
  artworkFontString, hasJapaneseKana, loadArtworkFonts, resolveArtworkGlyph, splitGraphemes, type ArtworkGlyph,
} from './fonts';

export { splitGraphemes } from './fonts';

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const hardBreak = /^(?:\r\n|[\r\n\u2028\u2029])$/u;
const prohibitedStart = /^[\p{Pe}\p{Pf}、。，．：；？！‼⁇⁈⁉・…‥ー〜～々ゝゞヽヾぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ,.:;!?%]/u;
const prohibitedEnd = /^[\p{Ps}\p{Pi}“‘〈《「『【〔〖〘〚]$/u;
const nonBreakingSpace = /^[\u00a0\u202f\u2060]$/u;

interface Glyph extends ArtworkGlyph {
  source: string;
}

interface Breaks {
  preferred: boolean[];
  permissible: boolean[];
}

interface Run extends ArtworkGlyph {
  x: number;
  ink?: Box;
}

interface TextLine {
  width: number;
  inkOffset: number;
  height: number;
  baseline: number;
  runs: Run[];
  indent: number;
  spaceBefore: number;
  anchored?: boolean;
}

type Orientation = 'upright' | 'sideways' | 'corner';

interface VerticalGlyph extends Glyph {
  orientation: Orientation;
}

interface VerticalCell extends VerticalGlyph {
  width: number;
  advance: number;
  inkCenterX: number;
  inkCenterY: number;
  horizontalAdvance: number;
  ink?: Box;
}

interface TextColumn {
  width: number;
  height: number;
  cells: VerticalCell[];
  offset: number;
}

export interface TextFlow {
  horizontalIndent?: readonly number[];
  horizontalGap?: readonly number[];
  verticalOffset?: readonly number[];
}

export interface TextLayout {
  lines: TextLine[];
  columns: TextColumn[];
  size: number;
  scale: number;
  overflow: boolean;
  width: number;
  height: number;
  ink?: Box;
}

function prepareGlyphs(object: TextObject): Glyph[] {
  const japanese = hasJapaneseKana(object.text);
  const appearances = new Map<string, ArtworkGlyph>();
  return splitGraphemes(object.text).map((source) => {
    let glyph = appearances.get(source);
    if (!glyph) {
      glyph = resolveArtworkGlyph(source === '\t' ? '    ' : source, object.style.font, japanese);
      appearances.set(source, glyph);
    }
    return { ...glyph, source };
  });
}

function lineBreaks(text: string, glyphs: readonly Glyph[]): Breaks {
  const permissible = Array<boolean>(glyphs.length + 1).fill(true);
  const preferred = Array<boolean>(glyphs.length + 1).fill(true);
  const indexAtOffset = new Map<number, number>();
  let offset = 0;
  for (let index = 0; index < glyphs.length; index++) {
    indexAtOffset.set(offset, index);
    const previous = glyphs[index - 1]?.source;
    const current = glyphs[index].source;
    offset += current.length;
    if (previous && (prohibitedStart.test(current) || prohibitedEnd.test(previous) ||
      nonBreakingSpace.test(current) || nonBreakingSpace.test(previous))) {
      permissible[index] = false;
      preferred[index] = false;
    }
  }
  for (const word of wordSegmenter.segment(text)) {
    if (!word.isWordLike || eastAsian.test(word.segment)) continue;
    const start = indexAtOffset.get(word.index);
    if (start === undefined) continue;
    const end = indexAtOffset.get(word.index + word.segment.length) ?? glyphs.length;
    preferred.fill(false, start + 1, end);
  }
  return { preferred, permissible };
}

function hardSpans(glyphs: readonly Glyph[]): [number, number][] {
  const spans: [number, number][] = [];
  let start = 0;
  for (let index = 0; index < glyphs.length; index++) {
    if (!hardBreak.test(glyphs[index].source)) continue;
    spans.push([start, index]);
    start = index + 1;
  }
  if (glyphs.length) spans.push([start, glyphs.length]);
  return spans;
}

function wrapSpan(start: number, end: number, permits: Breaks, fits: (start: number, end: number) => boolean) {
  if (start === end) return [[start, end]];
  const segments: [number, number][] = [];
  while (start < end) {
    let best = start;
    let high = Math.min(end, start + 8);
    while (fits(start, high)) {
      best = high;
      if (high === end) break;
      high = Math.min(end, start + (high - start) * 2);
    }
    let low = best + 1;
    if (high !== best) high--;
    while (low <= high) {
      const candidate = Math.floor((low + high) / 2);
      if (fits(start, candidate)) {
        best = candidate;
        low = candidate + 1;
      } else high = candidate - 1;
    }
    let chosen = best;
    if (best < end) {
      while (chosen > start && !permits.preferred[chosen]) chosen--;
      if (chosen === start) {
        chosen = best;
        while (chosen > start && !permits.permissible[chosen]) chosen--;
      }
    }
    chosen = Math.max(start + 1, chosen);
    segments.push([start, chosen]);
    start = chosen;
  }
  return segments;
}

function hasLetterSpacing(ctx: CanvasRenderingContext2D): boolean {
  return 'letterSpacing' in ctx;
}

function setCanvasFont(ctx: CanvasRenderingContext2D, font: string | null, size: number, tracking: number) {
  ctx.font = artworkFontString(font, size);
  if (hasLetterSpacing(ctx)) ctx.letterSpacing = `${tracking}px`;
}

function advance(ctx: CanvasRenderingContext2D, text: string, tracking: number, metrics: TextMetrics): number {
  return hasLetterSpacing(ctx) || !tracking ? metrics.width : metrics.width + splitGraphemes(text).length * tracking;
}

function measuredInk(metrics: TextMetrics): Box | undefined {
  const left = -(metrics.actualBoundingBoxLeft || 0);
  const right = metrics.actualBoundingBoxRight || 0;
  const top = -(metrics.actualBoundingBoxAscent || 0);
  const bottom = metrics.actualBoundingBoxDescent || 0;
  return right > left && bottom > top ? { left, right, top, bottom } : undefined;
}

function joinInk(a: Box | undefined, b: Box | undefined): Box | undefined {
  if (!a || !b) return a ?? b;
  return { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) };
}

function translateInk(ink: Box | undefined, x: number, y: number): Box | undefined {
  return ink && { left: x + ink.left, right: x + ink.right, top: y + ink.top, bottom: y + ink.bottom };
}

function measureLine(
  ctx: CanvasRenderingContext2D, glyphs: Glyph[], start: number, end: number,
  size: number, tracking: number, lineHeight: number,
): TextLine {
  let ascent = size * 0.76;
  let descent = size * 0.22;
  let cursor = 0;
  let left = 0;
  let right = 0;
  const runs: Run[] = [];
  while (start < end) {
    const font = glyphs[start].font;
    let text = glyphs[start++].text;
    while (start < end && glyphs[start].font === font) text += glyphs[start++].text;
    setCanvasFont(ctx, font, size, tracking);
    const metrics = ctx.measureText(text);
    ascent = Math.max(ascent, metrics.actualBoundingBoxAscent || 0);
    descent = Math.max(descent, metrics.actualBoundingBoxDescent || 0);
    left = Math.min(left, cursor - (metrics.actualBoundingBoxLeft || 0));
    right = Math.max(right, cursor + (metrics.actualBoundingBoxRight || 0));
    runs.push({ text, x: cursor, font, ink: measuredInk(metrics) });
    cursor += advance(ctx, text, tracking, metrics);
    right = Math.max(right, cursor);
  }
  const height = Math.max(size * lineHeight, ascent + descent);
  return { width: right - left, inkOffset: -left, height, baseline: ascent + (height - ascent - descent) / 2, runs, indent: 0, spaceBefore: 0 };
}

function horizontalLayout(ctx: CanvasRenderingContext2D, object: TextObject, glyphs: Glyph[], breaks: Breaks, scale: number,
  flow?: TextFlow): TextLayout {
  const size = object.style.size * scale;
  const tracking = object.style.tracking * scale;
  const measure = (start: number, end: number) => measureLine(ctx, glyphs, start, end, size, tracking, object.lineHeight);
  if (object.baselineAnchor !== undefined && glyphs.length && !glyphs.some((glyph) => hardBreak.test(glyph.source))) {
    const line = measure(0, glyphs.length);
    const box = line.runs.reduce<Box | undefined>((bounds, run) => joinInk(bounds, translateInk(run.ink, run.x, 0)), undefined);
    const width = box ? box.right - box.left : 0;
    const baseline = object.baselineAnchor * object.h;
    const height = box ? box.bottom - box.top : 0;
    return {
      lines: [{ ...line, baseline, width, inkOffset: -(box?.left ?? 0), anchored: true }], columns: [], width, height, size, scale,
      overflow: width > object.w + .01 || !!box && (baseline + box.top < -.01 || baseline + box.bottom > object.h + .01),
    };
  }
  const lines = hardSpans(glyphs).flatMap(([start, end], paragraph) => {
    const requested = (flow?.horizontalIndent?.[paragraph] ?? 0) * object.w;
    const indent = requested ? Math.max(0, Math.min(requested, object.w - measure(start, end).width)) : 0;
    const gap = (flow?.horizontalGap?.[paragraph] ?? 0) * object.h;
    return wrapSpan(start, end, breaks, (a, b) => measure(a, b).width <= object.w - indent + 0.01)
      .map(([a, b], index) => ({ ...measure(a, b), indent, spaceBefore: index === 0 ? gap : 0 }));
  });
  const width = lines.reduce((maximum, line) => Math.max(maximum, line.indent + line.width), 0);
  const height = lines.reduce((total, line) => total + line.spaceBefore + line.height, 0);
  return { lines, columns: [], width, height, size, scale, overflow: width > object.w + 0.01 || height > object.h + 0.01 };
}

const verticalForms: Record<string, string> = {
  '，': '︐', '、': '︑', '。': '︒', '：': '︓', '；': '︔', '！': '︕', '？': '︖',
  '〖': '︗', '〗': '︘', '…': '︙', '‥': '︰', '—': '︱', '–': '︲', '＿': '︳',
  '（': '︵', '）': '︶', '｛': '︷', '｝': '︸', '〔': '︹', '〕': '︺', '【': '︻', '】': '︼',
  '《': '︽', '》': '︾', '〈': '︿', '〉': '﹀', '「': '﹁', '」': '﹂', '『': '﹃', '』': '﹄',
  '［': '﹇', '］': '﹈',
};
const verticalCorners = /^[、。，．]$/u;
const sidewaysWord = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9]/u;
const sideways = /^[\u0021-\u007eー〜～〈〉《》【】〔〕［］（）–—…‥]$/u;

function orientGlyph(glyph: Glyph): VerticalGlyph {
  const form = verticalForms[glyph.source];
  if (form && glyph.font) {
    const alternate = resolveArtworkGlyph(form, glyph.font);
    if (alternate.font === glyph.font) return { ...glyph, text: alternate.text, orientation: 'upright' };
  }
  const orientation = verticalCorners.test(glyph.source) ? 'corner'
    : form || sideways.test(glyph.source) || sidewaysWord.test(glyph.source) ? 'sideways' : 'upright';
  return { ...glyph, orientation };
}

function prepareColumns(glyphs: Glyph[]): VerticalGlyph[] {
  const display: VerticalGlyph[] = [];
  for (const glyph of glyphs) {
    const previous = display.at(-1);
    if (previous && previous.font === glyph.font && sidewaysWord.test(glyph.source) && sidewaysWord.test(previous.source)) {
      previous.text += glyph.text;
      previous.source += glyph.source;
    } else display.push(orientGlyph(glyph));
  }
  return display;
}

function measureCell(ctx: CanvasRenderingContext2D, glyph: VerticalGlyph, size: number, tracking: number): VerticalCell {
  const rotated = glyph.orientation === 'sideways';
  setCanvasFont(ctx, glyph.font, size, rotated ? tracking : 0);
  const metrics = ctx.measureText(glyph.text);
  const left = metrics.actualBoundingBoxLeft || 0;
  const right = metrics.actualBoundingBoxRight || 0;
  const ascent = metrics.actualBoundingBoxAscent || 0;
  const descent = metrics.actualBoundingBoxDescent || 0;
  const horizontalAdvance = advance(ctx, glyph.text, rotated ? tracking : 0, metrics);
  const visibleWidth = left + right;
  const visibleHeight = ascent + descent;
  return {
    ...glyph, horizontalAdvance,
    ink: measuredInk(metrics),
    inkCenterX: (right - left) / 2,
    inkCenterY: (descent - ascent) / 2,
    width: Math.max(size, rotated ? visibleHeight : visibleWidth),
    advance: Math.max(1, rotated ? Math.max(horizontalAdvance, visibleWidth) : size + tracking),
  };
}

function verticalLayout(ctx: CanvasRenderingContext2D, object: TextObject, glyphs: VerticalGlyph[], breaks: Breaks, scale: number,
  flow?: TextFlow): TextLayout {
  const size = object.style.size * scale;
  const tracking = object.style.tracking * scale;
  const pitch = size * object.lineHeight;
  const cells = glyphs.map((glyph) => measureCell(ctx, glyph, size, tracking));
  const lengths = [0];
  for (const cell of cells) lengths.push(lengths[lengths.length - 1] + cell.advance);
  const heightBetween = (start: number, end: number) => lengths[end] - lengths[start];
  const columns = hardSpans(glyphs).flatMap(([start, end]) =>
    wrapSpan(start, end, breaks, (a, b) => heightBetween(a, b) <= object.h + 0.01).map(([a, b]) => {
      const items = cells.slice(a, b);
      return { cells: items, height: heightBetween(a, b), width: items.reduce((maximum, cell) => Math.max(maximum, cell.width), pitch) };
    }),
  ).map((column, index) => ({
    ...column,
    offset: Math.max(0, Math.min((flow?.verticalOffset?.[index] ?? 0) * object.h, object.h - column.height)),
  }));
  const width = columns.reduce((total, column) => total + column.width, 0);
  const height = columns.reduce((maximum, column) => Math.max(maximum, column.offset + column.height), 0);
  return { lines: [], columns, width, height, size, scale, overflow: width > object.w + 0.01 || height > object.h + 0.01 };
}

export function layoutText(ctx: CanvasRenderingContext2D, object: TextObject, flow?: TextFlow): TextLayout {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const glyphs = prepareGlyphs(object);
  let measure: (scale: number) => TextLayout;
  if (object.writingMode === 'vertical') {
    const columns = prepareColumns(glyphs);
    const breaks = lineBreaks(object.text, columns);
    measure = (scale) => verticalLayout(ctx, object, columns, breaks, scale, flow);
  } else {
    const breaks = lineBreaks(object.text, glyphs);
    measure = (scale) => horizontalLayout(ctx, object, glyphs, breaks, scale, flow);
  }
  let result = measure(1);
  if (result.overflow && object.autoFit && object.minSize < object.style.size) {
    let minimum = Math.max(1, object.minSize);
    let maximum = object.style.size;
    result = measure(minimum / object.style.size);
    if (!result.overflow) {
      for (let attempt = 0; attempt < 12 && maximum - minimum > 0.1; attempt++) {
        const size = (minimum + maximum) / 2;
        const candidate = measure(size / object.style.size);
        if (candidate.overflow) maximum = size;
        else {
          minimum = size;
          result = candidate;
        }
      }
    }
  }
  result.ink = positionedText(object, result, undefined);
  ctx.restore();
  return result;
}

function paintRun(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, tracking: number) {
  if (hasLetterSpacing(ctx) || !tracking) {
    ctx.fillText(text, x, y);
    return;
  }
  let prefix = '';
  let trackingOffset = 0;
  for (const glyph of splitGraphemes(text)) {
    ctx.fillText(glyph, x + ctx.measureText(prefix).width + trackingOffset, y);
    prefix += glyph;
    trackingOffset += tracking;
  }
}

type PaintRun = (run: ArtworkGlyph, x: number, y: number, tracking: number, turn?: { x: number; y: number }) => void;

function horizontalPosition(object: TextObject, layout: TextLayout, tracking: number, paint?: PaintRun) {
  const anchored = layout.lines[0]?.anchored;
  const available = Math.max(0, object.h - layout.height);
  let top = anchored || object.vertical === 'top' ? 0 : object.vertical === 'middle' ? available / 2 : available;
  let ink: Box | undefined;
  for (const line of layout.lines) {
    top += line.spaceBefore;
    const extra = object.w - line.indent - line.width;
    const left = line.indent + line.inkOffset + (object.align === 'center' ? extra / 2 : object.align === 'right' ? extra : 0);
    for (const run of line.runs) {
      const x = left + run.x;
      const y = top + line.baseline;
      if (paint) paint(run, x, y, tracking);
      else ink = joinInk(ink, translateInk(run.ink, x, y));
    }
    top += line.height;
  }
  return ink;
}

function verticalPosition(object: TextObject, layout: TextLayout, tracking: number, paint?: PaintRun) {
  const available = Math.max(0, object.w - layout.width);
  let right = object.w - (object.vertical === 'middle' ? available / 2 : object.vertical === 'bottom' ? available : 0);
  let ink: Box | undefined;
  for (const column of layout.columns) {
    const extra = Math.max(0, object.h - column.offset - column.height);
    let top = column.offset + (object.align === 'center' ? extra / 2 : object.align === 'right' ? extra : 0);
    const x = right - column.width / 2;
    for (const cell of column.cells) {
      if (cell.orientation === 'sideways') {
        const turn = { x, y: top + cell.advance / 2 };
        const ox = -cell.inkCenterX;
        const oy = -cell.inkCenterY;
        if (paint) paint(cell, ox, oy, tracking, turn);
        else if (cell.ink) ink = joinInk(ink, {
          left: turn.x - oy - cell.ink.bottom, right: turn.x - oy - cell.ink.top,
          top: turn.y + ox + cell.ink.left, bottom: turn.y + ox + cell.ink.right,
        });
      } else {
        const corner = cell.orientation === 'corner';
        const ox = corner ? x + layout.size * 0.28 - cell.inkCenterX : x - cell.horizontalAdvance / 2;
        const oy = corner ? top + layout.size * 0.23 - cell.inkCenterY : top + layout.size * 0.83;
        if (paint) paint(cell, ox, oy, 0);
        else ink = joinInk(ink, translateInk(cell.ink, ox, oy));
      }
      top += cell.advance;
    }
    right -= column.width;
  }
  return ink;
}

function positionedText(object: TextObject, layout: TextLayout, paint?: PaintRun) {
  const tracking = object.style.tracking * layout.scale;
  return object.writingMode === 'vertical' ? verticalPosition(object, layout, tracking, paint)
    : horizontalPosition(object, layout, tracking, paint);
}

export function drawText(ctx: CanvasRenderingContext2D, object: TextObject, color: string, layout = layoutText(ctx, object)): TextLayout {
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  positionedText(object, layout, (run, x, y, tracking, turn) => {
    setCanvasFont(ctx, run.font, layout.size, tracking);
    if (turn) {
      ctx.save();
      ctx.translate(turn.x, turn.y);
      ctx.rotate(Math.PI / 2);
    }
    paintRun(ctx, run.text, x, y, tracking);
    if (turn) ctx.restore();
  });
  ctx.restore();
  return layout;
}

export async function ensureTextFonts(objects: readonly TextObject[]): Promise<void> {
  const ids = new Set<string>();
  for (const object of objects) {
    if (!object.visible || !object.text) continue;
    ids.add(object.style.font);
    const glyphs = prepareGlyphs(object);
    const display = object.writingMode === 'vertical' ? prepareColumns(glyphs) : glyphs;
    for (const glyph of display) if (glyph.font) ids.add(glyph.font);
  }
  await loadArtworkFonts(ids);
}
