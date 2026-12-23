import type { Geometry } from './model';

export type Point = { x: number; y: number };
export type Box = { left: number; top: number; right: number; bottom: number };
export type Axis = 'x' | 'y';
export type Metric = 'start' | 'center' | 'end';

export interface Anchor {
  id: string;
  bounds: Box;
  artboard?: boolean;
}

export interface AlignmentGuide {
  kind: 'align';
  axis: Axis;
  at: number;
  from: number;
  to: number;
  scope: 'object' | 'artboard-edge' | 'artboard-center';
}

export interface SpacingGuide {
  kind: 'gap';
  axis: Axis;
  from: number;
  to: number;
  cross: number;
}

export interface SnapPointGuide {
  kind: 'point';
  axis: Axis;
  point: Point;
}

export type Guide = AlignmentGuide | SpacingGuide | SnapPointGuide;

export interface Snap {
  id: string;
  metric: Metric;
  target: number;
  delta: number;
  priority: number;
  makeGuides: (bounds: Box) => Guide[];
}

export type Snaps = Partial<Record<Axis, Snap>>;
type Metrics = Partial<Record<Axis, readonly Metric[]>>;

const metrics = ['start', 'center', 'end'] as const;
const snapDistance = 4;
const releaseDistance = 7;

export function rotatePoint(point: Point, degrees: number): Point {
  const angle = degrees * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

export function frameCorners(frame: Geometry): Point[] {
  const center = { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 };
  return [
    { x: -frame.w / 2, y: -frame.h / 2 },
    { x: frame.w / 2, y: -frame.h / 2 },
    { x: frame.w / 2, y: frame.h / 2 },
    { x: -frame.w / 2, y: frame.h / 2 },
  ].map(corner => {
    const rotated = rotatePoint(corner, frame.rotation);
    return { x: center.x + rotated.x, y: center.y + rotated.y };
  });
}

export function frameBounds(frame: Geometry): Box {
  const corners = frameCorners(frame);
  return {
    left: Math.min(...corners.map(point => point.x)),
    top: Math.min(...corners.map(point => point.y)),
    right: Math.max(...corners.map(point => point.x)),
    bottom: Math.max(...corners.map(point => point.y)),
  };
}

export function unionBounds(frames: Geometry[]): Box {
  const [first, ...rest] = frames.map(frameBounds);
  return rest.reduce((box, next) => ({
    left: Math.min(box.left, next.left), top: Math.min(box.top, next.top),
    right: Math.max(box.right, next.right), bottom: Math.max(box.bottom, next.bottom),
  }), first);
}

export function pointInFrame(point: Point, frame: Geometry): boolean {
  const local = rotatePoint({ x: point.x - frame.x - frame.w / 2, y: point.y - frame.y - frame.h / 2 }, -frame.rotation);
  return Math.abs(local.x) <= frame.w / 2 && Math.abs(local.y) <= frame.h / 2;
}

export function frameIntersectsBox(frame: Geometry, box: Box): boolean {
  const corners = frameCorners(frame);
  const boxCorners = [
    { x: box.left, y: box.top }, { x: box.right, y: box.top },
    { x: box.right, y: box.bottom }, { x: box.left, y: box.bottom },
  ];
  const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }, rotatePoint({ x: 1, y: 0 }, frame.rotation), rotatePoint({ x: 0, y: 1 }, frame.rotation)];
  return axes.every(axis => {
    const frameProjection = corners.map(point => point.x * axis.x + point.y * axis.y);
    const boxProjection = boxCorners.map(point => point.x * axis.x + point.y * axis.y);
    return Math.max(...frameProjection) >= Math.min(...boxProjection) && Math.max(...boxProjection) >= Math.min(...frameProjection);
  });
}

const perpendicular = (axis: Axis): Axis => axis === 'x' ? 'y' : 'x';

export function coordinate(box: Box, axis: Axis, metric: Metric): number {
  const start = axis === 'x' ? box.left : box.top;
  const end = axis === 'x' ? box.right : box.bottom;
  if (metric === 'start') return start;
  if (metric === 'end') return end;
  return (start + end) / 2;
}

function overlap(a: Box, b: Box, axis: Axis) {
  return [Math.max(coordinate(a, axis, 'start'), coordinate(b, axis, 'start')),
    Math.min(coordinate(a, axis, 'end'), coordinate(b, axis, 'end'))] as const;
}

function gapGuide(before: Box, after: Box, axis: Axis): SpacingGuide | undefined {
  const crossAxis = perpendicular(axis);
  const [low, high] = overlap(before, after, crossAxis);
  const from = coordinate(before, axis, 'end');
  const to = coordinate(after, axis, 'start');
  if (high <= low || to <= from) return undefined;
  return { kind: 'gap', axis, from, to, cross: (low + high) / 2 };
}

function equalGaps(a?: SpacingGuide, b?: SpacingGuide): Guide[] {
  if (!a || !b || Math.abs((a.to - a.from) - (b.to - b.from)) > 0.75) return [];
  return [a, b];
}

function spacingCandidates(bounds: Box, anchors: Anchor[], axis: Axis, allowed: readonly Metric[], moving: boolean, scale: number): Snap[] {
  const cross = perpendicular(axis);
  const start = coordinate(bounds, axis, 'start');
  const end = coordinate(bounds, axis, 'end');
  const middle = (start + end) / 2;
  const neighbors = anchors.filter(anchor => {
    if (anchor.artboard) return false;
    const [low, high] = overlap(anchor.bounds, bounds, cross);
    return high > low;
  });
  // Look on both sides of the moving center so small overlaps still snap back to a measured gap.
  const tolerance = releaseDistance / scale;
  const before = neighbors.filter(anchor => coordinate(anchor.bounds, axis, 'center') < middle &&
    coordinate(anchor.bounds, axis, 'end') <= start + tolerance)
    .sort((a, b) => coordinate(b.bounds, axis, 'end') - coordinate(a.bounds, axis, 'end') || a.id.localeCompare(b.id));
  const after = neighbors.filter(anchor => coordinate(anchor.bounds, axis, 'center') > middle &&
    coordinate(anchor.bounds, axis, 'start') >= end - tolerance)
    .sort((a, b) => coordinate(a.bounds, axis, 'start') - coordinate(b.bounds, axis, 'start') || a.id.localeCompare(b.id));
  const result: Snap[] = [];
  function offer(id: string, metric: Metric, target: number, makeGuides: Snap['makeGuides']) {
    if (!allowed.includes(metric)) return;
    result.push({ id, metric, target, delta: target - coordinate(bounds, axis, metric), priority: 0, makeGuides });
  }
  if (before[0] && after[0]) {
    const left = before[0];
    const right = after[0];
    const from = coordinate(left.bounds, axis, 'end');
    const to = coordinate(right.bounds, axis, 'start');
    const makeGuides = (updated: Box) => equalGaps(gapGuide(left.bounds, updated, axis), gapGuide(updated, right.bounds, axis));
    const id = `between/${left.id}/${right.id}`;
    if (moving && to - from > end - start) {
      offer(id, 'center', (from + to) / 2, makeGuides);
    } else if (!moving && start > from && to > end) {
      offer(`${id}/start`, 'start', from + to - end, makeGuides);
      offer(`${id}/end`, 'end', to - start + from, makeGuides);
    }
  }
  if (before[0] && before[1]) {
    const nearest = before[0];
    const other = before[1];
    const existing = gapGuide(other.bounds, nearest.bounds, axis);
    if (existing) offer(`repeat/${other.id}/${nearest.id}/start`, 'start', existing.to - existing.from + coordinate(nearest.bounds, axis, 'end'),
      updated => equalGaps(existing, gapGuide(nearest.bounds, updated, axis)));
  }
  if (after[0] && after[1]) {
    const nearest = after[0];
    const other = after[1];
    const existing = gapGuide(nearest.bounds, other.bounds, axis);
    if (existing) offer(`repeat/${nearest.id}/${other.id}/end`, 'end', coordinate(nearest.bounds, axis, 'start') - (existing.to - existing.from),
      updated => equalGaps(gapGuide(updated, nearest.bounds, axis), existing));
  }
  return result;
}

export function findSnaps(bounds: Box, anchors: Anchor[], scale: number, previous: Snaps, allowed?: Metrics): Snaps {
  const result: Snaps = {};
  for (const axis of ['x', 'y'] as const) {
    const available = allowed ? (allowed[axis] ?? []) : metrics;
    if (!available.length) continue;
    const cross = perpendicular(axis);
    const candidates = spacingCandidates(bounds, anchors, axis, available, !allowed, scale);
    for (const anchor of anchors) {
      for (const from of available) {
        for (const to of metrics) {
          const target = coordinate(anchor.bounds, axis, to);
          const id = `${anchor.id}/${from}/${to}`;
          candidates.push({
            id, metric: from, target, delta: target - coordinate(bounds, axis, from),
            priority: from === to ? (anchor.artboard ? 1 : 2) : 3,
            makeGuides: updated => {
              const scope = !anchor.artboard ? 'object' : to === 'center' ? 'artboard-center' : 'artboard-edge';
              const movingStart = coordinate(updated, cross, 'start');
              const movingEnd = coordinate(updated, cross, 'end');
              const anchorStart = coordinate(anchor.bounds, cross, 'start');
              const anchorEnd = coordinate(anchor.bounds, cross, 'end');
              return [{ kind: 'align', axis, at: target, scope,
                from: scope === 'object' ? Math.min(movingStart, anchorStart) : anchorStart,
                to: scope === 'object' ? Math.max(movingEnd, anchorEnd) : anchorEnd,
              }];
            },
          });
        }
      }
    }
    const active = previous[axis];
    const held = active && candidates.find(candidate => candidate.id === active.id && Math.abs(candidate.delta) * scale <= releaseDistance);
    if (held) {
      result[axis] = held;
      continue;
    }
    result[axis] = candidates.filter(candidate => Math.abs(candidate.delta) * scale <= snapDistance)
      .sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta) || a.priority - b.priority || a.id.localeCompare(b.id))[0];
  }
  return result;
}

export function appliedGuides(bounds: Box, snaps: Snaps, scale = 1): Guide[] {
  return (['x', 'y'] as const).flatMap(axis => {
    const snap = snaps[axis];
    if (!snap || Math.abs(coordinate(bounds, axis, snap.metric) - snap.target) * scale > 0.3) return [];
    const guides = snap.makeGuides(bounds);
    if (!guides.length) return [];
    const cross = coordinate(bounds, perpendicular(axis), 'center');
    const point = axis === 'x' ? { x: snap.target, y: cross } : { x: cross, y: snap.target };
    return [...guides, { kind: 'point', axis, point } as SnapPointGuide];
  });
}
