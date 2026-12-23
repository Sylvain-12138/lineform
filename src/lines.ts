import { rotatePoint, type Box, type Point } from './guides';
import type { LineObject } from './model';

const markHeights = { straight: 8, graduated: 36, 'end-bar': 26, dashed: 8 };
const strokeWidths = { fine: 1, regular: 2, heavy: 4 };
const maxIntervals = 1000;

export const lineHeight = (variant: LineObject['variant'], boardWidth = 1080) => markHeights[variant] * boardWidth / 1080;
export const lineStroke = (weight: LineObject['weight'], boardWidth = 1080) => strokeWidths[weight] * boardWidth / 1080;
export const strokeFor = (object: LineObject, boardWidth = 1080) => object.strokeWidth ?? lineStroke(object.weight, boardWidth);
export const dashFor = (object: LineObject, boardWidth = 1080): [number, number] =>
  object.dash ?? [12 * boardWidth / 1080, 9 * boardWidth / 1080];

export function graduation(object: LineObject) {
  const fixedCount = object.fixedCount !== false;
  const stored = Math.max(1, Math.min(maxIntervals, Math.round(object.intervals ?? 4)));
  const interval = fixedCount ? object.w / stored : Math.max(1, object.intervalLength ?? object.w / stored);
  const count = fixedCount ? stored : Math.min(maxIntervals, Math.floor((object.w + 1e-7) / interval));
  return { fixedCount, count, interval };
}

export function updateGraduation(before: LineObject, after: LineObject): LineObject {
  if (after.variant !== 'graduated') return after;
  const old = graduation(before);
  const fixedCount = after.fixedCount !== false;
  const intervals = Math.max(1, Math.min(maxIntervals,
    Math.round(fixedCount && before.fixedCount === false ? old.count : after.intervals ?? old.count)));
  let w = after.w;
  let intervalLength = Math.max(1, after.intervalLength ?? old.interval);
  if (fixedCount && after.intervalLength !== before.intervalLength) w = Math.max(1, intervals * intervalLength);
  if (fixedCount) intervalLength = w / intervals;
  if (!fixedCount && before.fixedCount !== false) intervalLength = old.interval;
  return { ...after, w, fixedCount, intervals, intervalLength };
}

export interface LineSegment {
  from: Point;
  to: Point;
}

export function lineSegments(object: LineObject, boardWidth = 1080): LineSegment[] {
  const { w, h, variant } = object;
  const inset = Math.min(strokeFor(object, boardWidth) / 2, w / 2, h / 2);
  const top = inset;
  const bottom = h - inset;
  const start = variant === 'graduated' ? 0 : inset;
  const end = variant === 'graduated' ? w : w - inset;
  const base = variant === 'graduated' ? bottom : h / 2;
  const stroke = (x1: number, y1: number, x2: number, y2: number): LineSegment =>
    ({ from: { x: x1, y: y1 }, to: { x: x2, y: y2 } });
  if (variant === 'dashed') {
    const [dash, gap] = dashFor(object, boardWidth);
    const segments: LineSegment[] = [];
    for (let offset = start; offset < end && segments.length < 10000; offset += Math.max(1, dash + gap)) {
      segments.push(stroke(offset, base, Math.min(end, offset + dash), base));
    }
    return segments.length ? segments : [stroke(start, base, end, base)];
  }
  const segments = [stroke(start, base, end, base)];
  if (variant === 'end-bar') {
    segments.push(stroke(start, top, start, bottom), stroke(end, top, end, bottom));
  } else if (variant === 'graduated') {
    const { count, interval, fixedCount } = graduation(object);
    for (let i = 0; i <= count; i++) {
      const x = Math.min(end, start + interval * i);
      const length = i === 0 || Math.abs(end - x) < 1e-7 ? 1 : i * 2 === count ? .65 : .36;
      segments.push(stroke(x, base, x, bottom - (bottom - top) * length));
    }
    if (!fixedCount && count * interval < w - 1e-7) segments.push(stroke(end, base, end, top));
  }
  return segments;
}

export function lineVisualBounds(object: LineObject, boardWidth = 1080): Box {
  const radius = strokeFor(object, boardWidth) / 2;
  const points = lineSegments(object, boardWidth).flatMap(({ from, to }) => [from, to]);
  return { left: Math.min(...points.map((point) => point.x)) - radius, top: Math.min(...points.map((point) => point.y)) - radius,
    right: Math.max(...points.map((point) => point.x)) + radius, bottom: Math.max(...points.map((point) => point.y)) + radius };
}

function distanceToSegment(point: Point, { from, to }: LineSegment) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const projection = ((point.x - from.x) * dx + (point.y - from.y) * dy) / (dx * dx + dy * dy || 1);
  const t = Math.min(1, Math.max(0, projection));
  return Math.hypot(point.x - from.x - t * dx, point.y - from.y - t * dy);
}

export function hitLine(object: LineObject, point: Point, tolerance: number, boardWidth = 1080) {
  const rotated = rotatePoint({ x: point.x - object.x - object.w / 2, y: point.y - object.y - object.h / 2 }, -object.rotation);
  const local = { x: rotated.x + object.w / 2, y: rotated.y + object.h / 2 };
  return lineSegments(object, boardWidth).some((segment) => distanceToSegment(local, segment) <= tolerance + strokeFor(object, boardWidth) / 2);
}
