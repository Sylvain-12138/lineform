import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { permissions, type AssetObject, type Geometry, type Project, type SurroundStyle } from './model';
import { contentFrame, paintViewport, type RenderResult } from './render';
import { hitLine, lineVisualBounds } from './lines';
import { imageSourceFrame, imageVisibleBounds, sourceAfterApertureChange, zoomImageSource } from './images';
import { inversePoint, normalizedIds, sceneIndex, toLocal, type SceneEntry } from './scene';
import {
  appliedGuides, coordinate, findSnaps, frameCorners, frameIntersectsBox, pointInFrame, rotatePoint, unionBounds,
} from './guides';
import type { Anchor, Axis, Box, Guide, Metric, Point, Snaps } from './guides';
import './artboard.css';

export interface Viewport {
  zoom: number;
  x: number;
  y: number;
}

interface ArtboardProps {
  project: Project;
  selection: string[];
  onSelect: (ids: string[]) => void;
  onStart: () => void;
  onChange: (geometry: Record<string, Geometry>) => void;
  onCommit: () => void;
  onCancel: () => void;
  preview: boolean;
  textEditing?: boolean;
  surround: number;
  surroundStyle?: SurroundStyle;
  expanded?: string[];
  cropId?: string;
  onCropChange?: (id: string, change: (object: AssetObject) => AssetObject) => void;
  onEndCrop?: () => void;
  viewport: Viewport;
  onViewport: (viewport: Viewport) => void;
  onScale?: (scale: number) => void;
  onEditCopy: () => void;
  onRenderResult?: (overflow: string[], error?: string, fitted?: RenderResult['fitted']) => void;
}

const directions = {
  nw: { x: -1, y: -1 }, n: { x: 0, y: -1 }, ne: { x: 1, y: -1 }, e: { x: 1, y: 0 },
  se: { x: 1, y: 1 }, s: { x: 0, y: 1 }, sw: { x: -1, y: 1 }, w: { x: -1, y: 0 },
};
type ResizeHandle = keyof typeof directions;
type Handle = ResizeHandle | 'rotate';

interface DragBase {
  id: number;
  start: Point;
}

interface TransformDrag extends DragBase {
  type: 'move' | 'resize' | 'rotate';
  frames: Record<string, Geometry>;
  frame: Geometry;
  visual: Geometry[];
  lineIds: Set<string>;
  proportional: boolean;
  handle?: ResizeHandle;
  anchors: Anchor[];
  snaps: Snaps;
  started: boolean;
  last?: Point;
}

type CropEntry = SceneEntry & { object: AssetObject };
interface CropDrag extends DragBase {
  type: 'crop';
  entry: CropEntry;
  started: boolean;
  handle?: ResizeHandle;
}

type Drag = TransformDrag | CropDrag
  | (DragBase & { type: 'marquee'; original: string[]; extend: boolean })
  | (DragBase & { type: 'pan'; saved: Viewport });

interface Pinch {
  ids: [number, number];
  original: Viewport;
  center: Point;
  distance: number;
  crop?: CropEntry;
}

const allMetrics = ['start', 'center', 'end'] as const;
const minSize = 8;
const desktopHit = 16;
const touchHit = 40;
const cornerHandles = Object.keys(directions).filter(key => key.length === 2) as ResizeHandle[];
const resizeHandles = [...cornerHandles, 'n', 'e', 's', 'w'] as const;
const cursors = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
const cropHandles = ['n', 'e', 's', 'w'] as const;
const noIds: string[] = [];

type RGB = [number, number, number];
type Stroke = { color: string; rgb: RGB; opacity?: number };
type HaloAt = (point: Point, stroke: Stroke) => '#000' | '#fff' | undefined;
type HandleTarget = { name: Handle; at: Point; stem?: Point; cursor: string };

const selectionStroke: Stroke = { color: 'var(--blue, #2979ff)', rgb: [41, 121, 255] };
const guideStroke: Stroke = { color: 'var(--magenta, #f02d91)', rgb: [240, 45, 145], opacity: .94 };
const warningStroke: Stroke = { color: 'var(--warning, #e6b450)', rgb: [230, 180, 80] };
const black: RGB = [0, 0, 0];
const white: RGB = [255, 255, 255];

function isTextControl(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName));
}

function geometry(frame: Geometry): Geometry {
  const { x, y, w, h, rotation } = frame;
  return { x, y, w, h, rotation };
}

function asGeometry(box: Box): Geometry {
  return { x: box.left, y: box.top, w: box.right - box.left, h: box.bottom - box.top, rotation: 0 };
}

function center(frame: Geometry): Point {
  return { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 };
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function limit(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function handleTargets(points: Point[], rotation: number, size: { width: number; height: number }, handles: readonly ResizeHandle[], canRotate: boolean): HandleTarget[] {
  const rotationOptions = [0, 2, 1, 3].map(index => {
    const stem = midpoint(points[index], points[(index + 1) % 4]);
    const outward = rotatePoint({ x: 0, y: -21 }, rotation + index * 90);
    return { stem, at: { x: stem.x + outward.x, y: stem.y + outward.y } };
  });
  const rotationTarget = rotationOptions.find(({ at }) => at.x > 9 && at.x < size.width - 9 && at.y > 9 && at.y < size.height - 9) ?? rotationOptions[0];
  const positions: Record<ResizeHandle, Point> = {
    nw: points[0], ne: points[1], se: points[2], sw: points[3],
    n: midpoint(points[0], points[1]), e: midpoint(points[1], points[2]),
    s: midpoint(points[2], points[3]), w: midpoint(points[3], points[0]),
  };
  const targets: HandleTarget[] = handles.map(name => {
    const { x, y } = directions[name];
    const angle = Math.atan2(y, x) * 180 / Math.PI + rotation;
    const cursor = cursors[((Math.round(angle / 45) % 4) + 4) % 4];
    return { name, at: positions[name], cursor };
  });
  return canRotate ? [...targets, { ...rotationTarget, name: 'rotate', cursor: 'grab' }] : targets;
}

function closestHandle(point: Point, targets: HandleTarget[], pointer: string): HandleTarget | undefined {
  const radius = (pointer === 'touch' ? touchHit : desktopHit) / 2;
  let winner: HandleTarget | undefined;
  let nearest = Infinity;
  for (const target of targets) {
    const x = Math.abs(target.at.x - point.x);
    const y = Math.abs(target.at.y - point.y);
    const squared = x * x + y * y;
    if (x <= radius && y <= radius && squared < nearest - 0.0001) {
      winner = target;
      nearest = squared;
    }
  }
  return winner;
}

function unmeasuredAlignment(guide: Extract<Guide, { kind: 'align' }>, guides: Guide[], scale: number) {
  let spans = [{ from: guide.from, to: guide.to }];
  for (const gap of guides) {
    if (gap.kind !== 'gap' || gap.axis === guide.axis || Math.abs(gap.cross - guide.at) * scale >= .75) continue;
    spans = spans.flatMap(span => {
      if (gap.to <= span.from || gap.from >= span.to) return [span];
      return [{ from: span.from, to: gap.from }, { from: gap.to, to: span.to }].filter(part => part.to > part.from);
    });
  }
  return spans;
}

function boxFromPoints(a: Point, b: Point): Box {
  return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
}

function expandedFrame(frame: Geometry, padding: number): Geometry {
  return { ...frame, x: frame.x - padding, y: frame.y - padding, w: frame.w + padding * 2, h: frame.h + padding * 2 };
}

function boxOf(frame: Geometry): Box {
  return { left: frame.x, top: frame.y, right: frame.x + frame.w, bottom: frame.y + frame.h };
}

function visibleFrames(entries: ReadonlyMap<string, SceneEntry>, ink: RenderResult['ink'], board: Project) {
  const result = new Map<string, Geometry>();
  const byComponent = new Map<string, Point[]>();
  for (const entry of entries.values()) {
    const { object, world, visible, opacity } = entry;
    if (object.kind === 'component') continue;
    const image = object.kind === 'image' ? imageVisibleBounds(object) : undefined;
    const box = object.kind === 'line' ? lineVisualBounds(object, board.width) : image ? boxOf(image) : ink.get(object.id);
    const frame = box ? contentFrame(entry, box) : world;
    result.set(object.id, frame);
    if (!visible || opacity <= 0 || (object.kind === 'text' && !box) || (object.kind === 'image' && !box)) continue;
    const points = frameCorners(frame);
    for (const id of entry.ancestors) {
      const existing = byComponent.get(id);
      if (existing) existing.push(...points);
      else byComponent.set(id, points.slice());
    }
  }
  for (const [id, entry] of entries) {
    if (entry.object.kind !== 'component') continue;
    const points = byComponent.get(id);
    if (!points?.length) { result.set(id, entry.world); continue; }
    const origin = center(entry.world);
    const bounds = points.reduce((box, point) => {
      const at = rotatePoint({ x: point.x - origin.x, y: point.y - origin.y }, -entry.world.rotation);
      return { left: Math.min(box.left, at.x), top: Math.min(box.top, at.y), right: Math.max(box.right, at.x), bottom: Math.max(box.bottom, at.y) };
    }, { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
    const half = { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 };
    const shift = rotatePoint(half, entry.world.rotation);
    const w = bounds.right - bounds.left;
    const h = bounds.bottom - bounds.top;
    result.set(id, { x: origin.x + shift.x - w / 2, y: origin.y + shift.y - h / 2, w, h, rotation: entry.world.rotation });
  }
  return result;
}

function editable(entry: SceneEntry, action: 'canvasSelect' | 'group' | 'move' | 'resize' | 'rotate') {
  return permissions(entry.object)[action] && (!entry.locked || entry.object.protection === 'watermark');
}

function targetId(entry: SceneEntry, expanded: ReadonlySet<string>, selection: readonly string[]) {
  return entry.ancestors.find((id) => !expanded.has(id) && !selection.includes(entry.object.id)) ?? entry.object.id;
}

function hitObject(point: Point, index: ReadonlyMap<string, SceneEntry>, visible: ReadonlyMap<string, Geometry>, expanded: ReadonlySet<string>,
  selection: string[], width: number, scale: number, touch = false): SceneEntry | undefined {
  const candidates = [...index.values()];
  const tolerance = (touch ? 10 : 4) / scale;
  let empty: SceneEntry | undefined;
  for (let i = candidates.length - 1; i >= 0; i--) {
    const entry = candidates[i];
    const { object } = entry;
    if (!entry.visible || (object.kind === 'component' && object.children.length)) continue;
    const target = index.get(targetId(entry, expanded, selection));
    if (!target || !editable(target, 'canvasSelect')) continue;
    const hit = object.kind === 'line'
      ? hitLine(object, inversePoint(point, entry.transform), tolerance / entry.scale, width)
      : pointInFrame(point, expandedFrame(visible.get(object.id) ?? entry.world, tolerance));
    if (!hit) continue;
    if (entry.opacity > 0 && (object.kind !== 'text' || object.text.trim()) &&
      (object.kind !== 'image' || imageVisibleBounds(object))) return target;
    empty ??= target;
  }
  return empty;
}

function movableSelection(entries: SceneEntry[]) {
  return entries.filter(entry => editable(entry, entries.length === 1 ? 'move' : 'group'));
}

function guideAnchors(project: Project, index: ReadonlyMap<string, SceneEntry>, visible: ReadonlyMap<string, Geometry>,
  expanded: ReadonlySet<string>, ids: string[]): Anchor[] {
  const board: Box = { left: 0, top: 0, right: project.width, bottom: project.height };
  const excluded = new Set(ids.flatMap((id) => [id, ...(index.get(id)?.ancestors ?? [])]));
  const candidates = new Set<string>();
  for (const entry of index.values()) {
    if (!entry.visible || !entry.opacity || entry.object.protection === 'background' || excluded.has(entry.object.id) ||
      entry.ancestors.some((id) => ids.includes(id)) || (entry.object.kind === 'component' && expanded.has(entry.object.id)) ||
      (entry.object.kind === 'text' && !entry.object.text.trim())) continue;
    const id = targetId(entry, expanded, []);
    if (!excluded.has(id)) candidates.add(id);
  }
  const anchors = [...candidates].flatMap((id) => {
    const frame = visible.get(id);
    return frame ? [{ id, bounds: unionBounds([frame]) }] : [];
  });
  return [{ id: '$artboard', bounds: board, artboard: true }, ...anchors];
}

const clampZoom = (zoom: number) => Math.min(8, Math.max(0.2, zoom));

function fitViewport(viewport: Viewport, nextZoom: number, from: Point, to: Point, origin: Point): Viewport {
  const zoom = clampZoom(nextZoom);
  const ratio = zoom / viewport.zoom;
  return {
    zoom,
    x: to.x - origin.x - (from.x - origin.x - viewport.x) * ratio,
    y: to.y - origin.y - (from.y - origin.y - viewport.y) * ratio,
  };
}

function moveFrames(frames: Record<string, Geometry>, dx: number, dy: number): Record<string, Geometry> {
  return Object.fromEntries(Object.entries(frames).map(([id, frame]) => [id, { ...frame, x: frame.x + dx, y: frame.y + dy }]));
}

function rotateFrames(drag: TransformDrag, target: Point, shift: boolean): Record<string, Geometry> {
  const origin = center(drag.visual.length === 1 ? drag.visual[0] : asGeometry(unionBounds(drag.visual)));
  const angleAt = (point: Point) => Math.atan2(point.y - origin.y, point.x - origin.x);
  const pointerAngle = (angleAt(target) - angleAt(drag.start)) * 180 / Math.PI;
  const rotation = shift ? Math.round((drag.frame.rotation + pointerAngle) / 15) * 15 - drag.frame.rotation : pointerAngle;
  return Object.fromEntries(Object.entries(drag.frames).map(([id, frame]) => {
    const previous = center(frame);
    const rotated = rotatePoint({ x: previous.x - origin.x, y: previous.y - origin.y }, rotation);
    return [id, { ...frame, x: origin.x + rotated.x - frame.w / 2, y: origin.y + rotated.y - frame.h / 2, rotation: frame.rotation + rotation }];
  }));
}

function resizedFrame(original: Geometry, w: number, h: number, direction: Point): Geometry {
  const shift = rotatePoint({ x: direction.x * (w - original.w) / 2, y: direction.y * (h - original.h) / 2 }, original.rotation);
  return { ...original, x: original.x + original.w / 2 + shift.x - w / 2, y: original.y + original.h / 2 + shift.y - h / 2, w, h };
}

function resizedFrames(drag: TransformDrag, w: number, h: number): Record<string, Geometry> {
  const original = drag.frame;
  const next = resizedFrame(original, w, h, directions[drag.handle!]);
  const ids = Object.keys(drag.frames);
  if (ids.length === 1) {
    if (!drag.proportional) return { [ids[0]]: next };
    const object = drag.frames[ids[0]];
    const factor = w / original.w;
    const from = center(original);
    const to = center(next);
    const middle = center(object);
    const width = object.w * factor;
    const height = object.h * factor;
    return { [ids[0]]: { ...object, w: width, h: height,
      x: to.x + (middle.x - from.x) * factor - width / 2,
      y: to.y + (middle.y - from.y) * factor - height / 2 } };
  }
  const sx = w / original.w;
  const sy = h / original.h;
  return Object.fromEntries(ids.map(id => {
    const frame = drag.frames[id];
    const origin = center(frame);
    const swap = Math.abs(frame.rotation % 180) === 90;
    const objectW = frame.w * (swap ? sy : sx);
    const objectH = drag.lineIds.has(id) ? frame.h : frame.h * (swap ? sx : sy);
    return [id, {
      x: next.x + (origin.x - original.x) * sx - objectW / 2,
      y: next.y + (origin.y - original.y) * sy - objectH / 2,
      w: objectW, h: objectH, rotation: frame.rotation,
    }];
  }));
}

function resizeTransform(drag: TransformDrag, target: Point, scale: number, shift: boolean, disableSnap: boolean) {
  const frame = drag.frame;
  const direction = directions[drag.handle!];
  const delta = rotatePoint({ x: target.x - drag.start.x, y: target.y - drag.start.y }, -frame.rotation);
  const minW = Math.min(frame.w, minSize);
  const minH = Math.min(frame.h, minSize);
  let w = Math.max(minW, frame.w + delta.x * direction.x);
  let h = Math.max(minH, frame.h + delta.y * direction.y);
  const groupRotated = Object.keys(drag.frames).length > 1 && Object.values(drag.frames).some(object => object.rotation % 90 !== 0);
  const uniform = drag.proportional || groupRotated || (shift && !!direction.x && !!direction.y);
  const aspect = frame.h / frame.w;
  if (uniform) {
    const x = frame.w * direction.x;
    const y = frame.h * direction.y;
    const multiplier = 1 + (delta.x * x + delta.y * y) / (x * x + y * y);
    w = Math.max(minW, minH / aspect, frame.w * multiplier);
    h = w * aspect;
  }
  const raw = resizedFrames(drag, w, h);
  if (disableSnap) return { frames: raw, snaps: {}, guides: [] };

  const usingInk = drag.proportional && drag.visual.length === 1;
  const boundsFor = (width: number, height: number, frames = resizedFrames(drag, width, height)) =>
    unionBounds(usingInk ? [resizedFrame(frame, width, height, direction)] : Object.values(frames));
  const bounds = boundsFor(w, h, raw);
  const wStep = uniform || direction.x ? { x: 1, y: uniform ? aspect : 0 } : { x: 0, y: 0 };
  const hStep = !uniform && direction.y ? { x: 0, y: 1 } : { x: 0, y: 0 };
  const boundsW = boundsFor(w + wStep.x, h + wStep.y);
  const boundsH = boundsFor(w + hStep.x, h + hStep.y);
  const gradient = (axis: Axis, metric: Metric) => ({
    x: coordinate(boundsW, axis, metric) - coordinate(bounds, axis, metric),
    y: coordinate(boundsH, axis, metric) - coordinate(bounds, axis, metric),
  });
  const candidates = findSnaps(bounds, drag.anchors, scale, drag.snaps, {
    x: allMetrics.filter(metric => distance(gradient('x', metric), { x: 0, y: 0 }) > 0.2),
    y: allMetrics.filter(metric => distance(gradient('y', metric), { x: 0, y: 0 }) > 0.2),
  });
  const axes = (['x', 'y'] as const).filter(axis => !!candidates[axis])
    .sort((a, b) => Math.abs(candidates[a]!.delta) - Math.abs(candidates[b]!.delta));
  const plans: Snaps[] = axes.length === 2 ? [candidates, ...axes.map(axis => ({ [axis]: candidates[axis] }))] : [candidates];
  for (const snaps of plans) {
    const a = snaps.x;
    const b = snaps.y;
    const g = a ? gradient('x', a.metric) : { x: 0, y: 0 };
    const k = b ? gradient('y', b.metric) : { x: 0, y: 0 };
    let correction;
    if (a && b) {
      const determinant = g.x * k.y - g.y * k.x;
      if (Math.abs(determinant) <= 0.05) continue;
      correction = { x: (a.delta * k.y - b.delta * g.y) / determinant, y: (b.delta * g.x - a.delta * k.x) / determinant };
    } else {
      const selected = a ?? b;
      if (!selected) break;
      const axis = a ? g : k;
      const factor = selected.delta / (axis.x ** 2 + axis.y ** 2);
      correction = { x: axis.x * factor, y: axis.y * factor };
    }
    if (Math.hypot(correction.x, correction.y) * scale > 18) continue;
    const nextW = Math.max(uniform ? Math.max(minW, minH / aspect) : minW, w + wStep.x * correction.x);
    const nextH = uniform ? nextW * aspect : Math.max(minH, h + hStep.y * correction.y);
    const frames = resizedFrames(drag, nextW, nextH);
    const guides = appliedGuides(boundsFor(nextW, nextH, frames), snaps, scale);
    if ((!a || guides.some(guide => guide.axis === 'x')) && (!b || guides.some(guide => guide.axis === 'y'))) return { frames, snaps, guides };
  }
  return { frames: raw, snaps: {}, guides: [] };
}

function moveTransform(drag: TransformDrag, at: Point, scale: number, disableSnap: boolean) {
  const dx = at.x - drag.start.x;
  const dy = at.y - drag.start.y;
  const raw = moveFrames(drag.frames, dx, dy);
  const bounds = (x: number, y: number) => unionBounds(drag.visual.map((frame) => ({ ...frame, x: frame.x + x, y: frame.y + y })));
  const snaps = disableSnap ? {} : findSnaps(bounds(dx, dy), drag.anchors, scale, drag.snaps);
  for (let attempt = 0; attempt < 2 && (snaps.x || snaps.y); attempt++) {
    const x = dx + (snaps.x?.delta ?? 0);
    const y = dy + (snaps.y?.delta ?? 0);
    const frames = moveFrames(drag.frames, x, y);
    const guides = appliedGuides(bounds(x, y), snaps, scale);
    const invalid = (['x', 'y'] as const).filter(axis => snaps[axis] && !guides.some(guide => guide.axis === axis));
    if (!invalid.length) return { frames, snaps, guides };
    for (const axis of invalid) delete snaps[axis];
  }
  return { frames: raw, snaps: {}, guides: [] };
}

function sampleArtwork(canvas: HTMLCanvasElement, sample: HTMLCanvasElement): ImageData | undefined {
  const scale = 96 / Math.max(canvas.width, canvas.height);
  sample.width = Math.max(1, Math.round(canvas.width * scale));
  sample.height = Math.max(1, Math.round(canvas.height * scale));
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  if (!ctx || !canvas.width || !canvas.height) return undefined;
  ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
  return ctx.getImageData(0, 0, sample.width, sample.height);
}

function luminance(rgb: RGB) {
  const [r, g, b] = rgb.map(value => value <= 10.314 ? value / 3294.6 : ((value / 255 + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}

function contrast(a: number, b: number) {
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

function blend(top: RGB, bottom: RGB, alpha: number): RGB {
  return [0, 1, 2].map(channel => top[channel] * alpha + bottom[channel] * (1 - alpha)) as RGB;
}

function pixelCenter(value: number, dpr: number) {
  const halfPixel = dpr / 2;
  return (Math.round(value * dpr - halfPixel) + halfPixel) / dpr;
}

function lineEndpoints(from: Point, to: Point, dpr: number): [Point, Point] {
  if (Math.abs(from.x - to.x) < 0.0001) {
    const x = pixelCenter(from.x, dpr);
    return [{ x, y: from.y }, { x, y: to.y }];
  }
  if (Math.abs(from.y - to.y) < 0.0001) {
    const y = pixelCenter(from.y, dpr);
    return [{ x: from.x, y }, { x: to.x, y }];
  }
  return [from, to];
}

function haloSegments(from: Point, to: Point, stroke: Stroke, haloAt: HaloAt) {
  const segments = Math.min(120, Math.max(1, Math.ceil(distance(from, to) / 9)));
  const position = (t: number): Point => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
  const paths: { from: Point; to: Point; color: '#000' | '#fff' }[] = [];
  for (let index = 0; index < segments; index++) {
    const color = haloAt(position((index + 0.5) / segments), stroke);
    if (!color) continue;
    const start = position(index / segments);
    const end = position((index + 1) / segments);
    const previous = paths.at(-1);
    if (previous?.color === color && previous.to.x === start.x && previous.to.y === start.y) previous.to = end;
    else paths.push({ from: start, to: end, color });
  }
  return paths;
}

function OverlayLine({ from, to, haloAt, stroke, dashed = false, dpr }: {
  from: Point; to: Point; haloAt: HaloAt; stroke: Stroke; dashed?: boolean; dpr: number;
}) {
  const [start, end] = lineEndpoints(from, to, dpr);
  const line = { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
  const dash = dashed ? '4 3' : undefined;
  return <>
    {haloSegments(start, end, stroke, haloAt).map((segment, index) => <line key={index}
      data-halo x1={segment.from.x} y1={segment.from.y} x2={segment.to.x} y2={segment.to.y}
      stroke={segment.color} strokeWidth={2.5} strokeOpacity={0.9} strokeLinecap="butt"
      strokeDasharray={dash} strokeDashoffset={dashed ? -(distance(start, segment.from) % 7) : undefined} />)}
    <line {...line} className="lf-overlay-stroke" stroke={stroke.color} strokeWidth={1} strokeOpacity={stroke.opacity}
      strokeLinecap="butt" strokeDasharray={dash} />
  </>;
}

function Outline({ points, haloAt, stroke, dashed, dpr }: {
  points: Point[]; haloAt: HaloAt; stroke: Stroke; dashed?: boolean; dpr: number;
}) {
  return <>{points.map((from, index) => {
    const to = points[(index + 1) % points.length];
    return <OverlayLine key={index} from={from} to={to} haloAt={haloAt} stroke={stroke} dashed={dashed} dpr={dpr} />;
  })}</>;
}

export function Artboard({ project, selection, onSelect, onStart, onChange, onCommit, onCancel, preview, textEditing = false, surround, viewport,
  surroundStyle = 'solid', expanded = noIds, cropId, onCropChange, onEndCrop, onViewport, onScale, onEditCopy, onRenderResult }: ArtboardProps) {
  const workspace = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sampleCanvas = useRef<HTMLCanvasElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const pinch = useRef<Pinch | null>(null);
  const cropWheel = useRef<number | undefined>(undefined);
  const touchPoints = useRef(new Map<number, Point>());
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const statusRef = useRef(onRenderResult);
  statusRef.current = onRenderResult;
  const scaleRef = useRef(onScale);
  scaleRef.current = onScale;
  const [space, setSpace] = useState(false);
  const [pointerFocus, setPointerFocus] = useState(false);
  const [dragType, setDragType] = useState<Drag['type']>();
  const [hover, setHover] = useState<{ id: string; visible: boolean }>();
  const [handleHover, setHandleHover] = useState<Handle>();
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [guides, setGuides] = useState<Guide[]>([]);
  const [marquee, setMarquee] = useState<Box>();
  const [marqueeIds, setMarqueeIds] = useState<string[]>();
  const [sample, setSample] = useState<ImageData>();
  const [overflow, setOverflow] = useState<string[]>([]);
  const [ink, setInk] = useState<RenderResult['ink']>(() => new Map());
  const [paintedView, setPaintedView] = useState('');
  const viewKey = [project.templateId, project.ratio, project.calendar?.date, project.calendar?.edge, preview].join('/');
  const paintReady = paintedView === viewKey;
  const padding = size.width < 570 ? 30 : 64;
  const fit = Math.max(0.001, Math.min((size.width - padding) / project.width, (size.height - padding) / project.height));
  const scale = fit * viewport.zoom;
  const width = project.width * scale;
  const height = project.height * scale;
  const origin = { x: size.width / 2, y: size.height / 2 };
  const offset = { x: origin.x - width / 2 + viewport.x, y: origin.y - height / 2 + viewport.y };
  const dpr = window.devicePixelRatio || 1;
  const index = useMemo(() => sceneIndex(project.objects), [project.objects]);
  const visible = useMemo(() => visibleFrames(index, ink, project), [index, ink, project]);
  const open = useMemo(() => new Set(expanded), [expanded]);
  const highlighted = normalizedIds(project.objects, marqueeIds ?? selection).flatMap((id) => {
    const entry = index.get(id);
    return entry?.visible ? [entry] : [];
  });
  const movable = movableSelection(highlighted);
  const single = movable.length === 1 ? movable[0] : undefined;
  const inkFrame = (entry: SceneEntry) => visible.get(entry.object.id) ?? entry.world;
  const group = movable.length > 1 ? asGeometry(unionBounds(movable.map(inkFrame))) : single && inkFrame(single);
  const cropEntry = cropId ? index.get(cropId) : undefined;
  const cropping: CropEntry | undefined = cropEntry?.object.kind === 'image' && cropEntry.visible && editable(cropEntry, 'move')
    ? { ...cropEntry, object: cropEntry.object } : undefined;
  const handleFrame = cropping?.world ?? (group && expandedFrame(group, 3 / scale));
  const selectedFrame = handleFrame ? frameCorners(handleFrame).map(absolute) : [];
  const handles = cropping ? cropHandles : single?.object.kind === 'line' ? ['e', 'w'] as const
    : (single?.object.kind === 'text' || single?.object.kind === 'rect') && !single.object.protection ? resizeHandles : cornerHandles;
  const targets = handleFrame ? handleTargets(selectedFrame, handleFrame.rotation, size, handles,
    !cropping && (!single || editable(single, 'rotate'))) : [];
  const hoveredObject = hover && index.get(hover.id);
  const shownHover = hoveredObject?.visible && editable(hoveredObject, 'canvasSelect') && !selection.includes(hoveredObject.object.id) ? hoveredObject : undefined;
  const hoverAllowed = !preview && !textEditing && !dragType && !space && !cropping;

  function absolute(point: Point): Point {
    return { x: point.x * scale + offset.x, y: point.y * scale + offset.y };
  }

  function relative(point: Point): Point {
    return { x: (point.x - offset.x) / scale, y: (point.y - offset.y) / scale };
  }

  function local(point: { clientX: number; clientY: number }): Point {
    const bounds = workspace.current!.getBoundingClientRect();
    return { x: point.clientX - bounds.left, y: point.clientY - bounds.top };
  }

  function handleAt(point: Point, pointer: string) {
    const nearest = closestHandle(point, targets, pointer);
    if (!nearest || !handleFrame || nearest.name === 'rotate') return nearest;
    const interior = Math.min(6, Math.min(handleFrame.w, handleFrame.h) * scale / 4);
    // Give a small selected frame a draggable center when nearby enlarged targets overlap it.
    if (distance(point, absolute(center(handleFrame))) <= interior && distance(point, nearest.at) > 4) return undefined;
    return nearest;
  }

  function haloAt(point: Point, stroke: Stroke): ReturnType<HaloAt> {
    let background: RGB = [surround, surround, surround];
    if (sample && point.x >= 0 && point.y >= 0 && point.x < size.width && point.y < size.height) {
      const x = Math.floor(point.x * sample.width / size.width);
      const y = Math.floor(point.y * sample.height / size.height);
      const i = 4 * (y * sample.width + x);
      const rgba = sample.data;
      background = blend([rgba[i], rgba[i + 1], rgba[i + 2]], background, rgba[i + 3] / 255);
    }
    const backdrop = luminance(background);
    if (contrast(backdrop, luminance(blend(stroke.rgb, background, stroke.opacity ?? 1))) >= 3) return undefined;
    const against = (color: RGB) => Math.min(contrast(backdrop, luminance(color)),
      contrast(luminance(blend(stroke.rgb, color, stroke.opacity ?? 1)), luminance(color)));
    return against(black) >= against(white) ? '#000' : '#fff';
  }

  function clearHover() {
    setHandleHover(undefined);
    setHover(previous => previous?.visible ? { ...previous, visible: false } : previous);
  }

  function clearGesture(cancel: boolean) {
    const active = drag.current;
    drag.current = null;
    setDragType(undefined);
    setGuides([]);
    setMarquee(undefined);
    setMarqueeIds(undefined);
    clearHover();
    if (!active) return;
    if (cancel && active.type === 'pan') onViewport(active.saved);
    if ('started' in active && active.started) {
      if (cancel) onCancel();
      else onCommit();
    }
    if (workspace.current?.hasPointerCapture(active.id)) workspace.current.releasePointerCapture(active.id);
  }

  const clearRef = useRef(clearGesture);
  clearRef.current = clearGesture;

  function endCropWheel() {
    if (cropWheel.current === undefined) return;
    window.clearTimeout(cropWheel.current);
    cropWheel.current = undefined;
    onCommit();
  }

  function cropPoint(point: Point, entry: CropEntry) {
    const middle = center(entry.world);
    const local = rotatePoint({ x: point.x - middle.x, y: point.y - middle.y }, -entry.world.rotation);
    return { x: local.x / entry.scale + entry.object.w / 2, y: local.y / entry.scale + entry.object.h / 2 };
  }

  function applyCropGesture(active: CropDrag, at: Point) {
    const { entry } = active;
    const { object, world } = entry;
    const delta = rotatePoint({ x: at.x - active.start.x, y: at.y - active.start.y }, -world.rotation);
    if (active.handle) {
      const direction = directions[active.handle];
      const w = Math.max(Math.min(world.w, entry.scale * minSize), world.w + direction.x * delta.x);
      const h = Math.max(Math.min(world.h, entry.scale * minSize), world.h + direction.y * delta.y);
      const frame = toLocal(resizedFrame(world, w, h, direction), entry.transform);
      onCropChange?.(object.id, () => ({ ...object, ...frame, source: sourceAfterApertureChange(object, frame) }));
    } else {
      const source = { ...object.source, x: object.source.x + delta.x / entry.scale, y: object.source.y + delta.y / entry.scale };
      onCropChange?.(object.id, () => ({ ...object, source }));
    }
  }

  function applyTransform(active: TransformDrag, at: Point, shift: boolean, disableSnap: boolean) {
    if (active.type === 'rotate') {
      onChange(rotateFrames(active, at, shift));
      return;
    }
    const result = active.type === 'resize' ? resizeTransform(active, at, scale, shift, disableSnap)
      : moveTransform(active, at, scale, disableSnap);
    active.snaps = result.snaps;
    onChange(result.frames);
    setGuides(result.guides);
  }

  const transformRef = useRef(applyTransform);
  transformRef.current = applyTransform;

  useEffect(() => {
    const node = workspace.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (size.width > 1 && size.height > 1) scaleRef.current?.(scale);
  }, [scale, size.width, size.height]);

  useEffect(() => {
    let current = true;
    const node = canvas.current;
    if (node) paintViewport(node, project, { ...size, ...offset, scale, dpr, clipped: preview,
      cropId: cropping?.object.id, isCurrent: () => current }).then(result => {
      if (!current) return;
      sampleCanvas.current ??= document.createElement('canvas');
      setSample(sampleArtwork(node, sampleCanvas.current));
      setOverflow(result.overflow);
      setInk(result.ink);
      setPaintedView(viewKey);
      statusRef.current?.(result.overflow, undefined, result.fitted);
    }).catch((reason: unknown) => {
      if (!current) return;
      setOverflow([]);
      statusRef.current?.([], reason instanceof Error ? reason.message : '画板暂时无法显示');
    });
    return () => { current = false; };
  }, [project, size, offset.x, offset.y, scale, dpr, preview, cropping?.object.id, viewKey]);

  useEffect(() => {
    function modifier(event: KeyboardEvent) {
      const active = drag.current;
      if (!active || active.type === 'crop' || !('started' in active) || !active.started || !active.last || !['Alt', 'Shift'].includes(event.key)) return;
      event.preventDefault();
      transformRef.current(active, active.last, event.shiftKey, event.altKey);
    }
    function down(event: KeyboardEvent) {
      if (event.target === workspace.current) setPointerFocus(false);
      modifier(event);
      if (event.key === 'Escape' && (drag.current || pinch.current)) {
        event.preventDefault();
        event.stopPropagation();
        clearRef.current(true);
        if (pinch.current) {
          if (pinch.current.crop) onCancel();
          else onViewport(pinch.current.original);
          pinch.current = null;
          touchPoints.current.clear();
        }
        return;
      }
      if (event.key === 'Escape' && cropId && !textEditing && (event.target === workspace.current || event.target === document.body)) {
        event.preventDefault();
        event.stopPropagation();
        endCropWheel();
        onEndCrop?.();
      }
      if (!preview && !textEditing && event.code === 'Space' && !isTextControl(event.target) && !(event.target instanceof HTMLButtonElement) &&
          (event.target === document.body || (event.target instanceof Node && workspace.current?.contains(event.target)))) {
        event.preventDefault();
        setSpace(true);
      }
    }
    function up(event: KeyboardEvent) {
      modifier(event);
      if (event.code === 'Space') setSpace(false);
    }
    function blur() {
      setSpace(false);
      clearRef.current(true);
      if (pinch.current?.crop) onCancel();
      else if (pinch.current) onViewport(pinch.current.original);
      pinch.current = null;
      touchPoints.current.clear();
      endCropWheel();
    }
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [onViewport, preview, textEditing, cropId, onEndCrop, onCancel, onCommit]);

  useEffect(() => {
    if (!preview && !textEditing) return;
    clearRef.current(true);
    setSpace(false);
    endCropWheel();
  }, [preview, textEditing]);

  const wheelRef = useRef<(event: WheelEvent) => void>(() => {});
  wheelRef.current = (event) => {
    event.preventDefault();
    if (drag.current || pinch.current) return;
    const current = viewportRef.current;
    const delta = Math.max(-120, Math.min(120, event.deltaY * (event.deltaMode === 1 ? 16 : 1)));
    const point = local(event);
    if (cropping && onCropChange && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      const anchor = cropPoint(relative(point), cropping);
      const ghost = imageSourceFrame(cropping.object);
      if (anchor.x >= 0 && anchor.x <= cropping.object.w && anchor.y >= 0 && anchor.y <= cropping.object.h || ghost && pointInFrame(anchor, ghost)) {
        if (cropWheel.current === undefined) onStart();
        else window.clearTimeout(cropWheel.current);
        const factor = Math.exp(-delta * .0024);
        onCropChange(cropping.object.id, (image) => ({ ...image, source: zoomImageSource(image, limit(image.source.scale * factor, .0001, 10000), anchor) }));
        cropWheel.current = window.setTimeout(endCropWheel, 180);
        return;
      }
    }
    if (event.shiftKey && !event.ctrlKey && !event.metaKey) {
      onViewport({ ...current, x: current.x - (event.deltaX || delta) });
    } else {
      onViewport(fitViewport(current, current.zoom * Math.exp(-delta * 0.0024), point, point, origin));
    }
  };

  useEffect(() => {
    const node = workspace.current;
    if (!node || preview) return;
    const wheel = (event: WheelEvent) => wheelRef.current(event);
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [preview]);

  function startPinch() {
    const entries = [...touchPoints.current.entries()];
    if (entries.length !== 2) return;
    const [[idA, a], [idB, b]] = entries;
    const originalCrop = drag.current?.type === 'crop' ? drag.current.entry : cropping;
    clearGesture(true);
    workspace.current?.setPointerCapture(idA);
    workspace.current?.setPointerCapture(idB);
    const middle = midpoint(a, b);
    const crop = originalCrop && pointInFrame(relative(middle), originalCrop.world) ? originalCrop : undefined;
    if (crop) onStart();
    pinch.current = { ids: [idA, idB], original: viewportRef.current, center: middle, distance: Math.max(1, distance(a, b)), crop };
  }

  function pointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (preview || !paintReady || (event.button !== 0 && event.button !== 1)) return;
    const position = local(event);
    if (event.pointerType === 'touch') {
      touchPoints.current.set(event.pointerId, position);
      workspace.current?.setPointerCapture(event.pointerId);
      if (touchPoints.current.size >= 2) {
        event.preventDefault();
        if (!pinch.current) startPinch();
        return;
      }
    }
    if (drag.current || pinch.current) return;
    endCropWheel();
    event.preventDefault();
    setPointerFocus(true);
    workspace.current?.focus({ preventScroll: true });
    clearHover();
    const start = relative(position);
    const id = event.pointerId;
    if (event.button === 1 || space) {
      drag.current = { type: 'pan', id, start: position, saved: viewportRef.current };
    } else if (cropping) {
      const handle = handleAt(position, event.pointerType)?.name;
      const ghost = imageSourceFrame(cropping.object);
      const point = cropPoint(start, cropping);
      if (!handle && !pointInFrame(start, cropping.world) && !(ghost && pointInFrame(point, ghost))) return;
      drag.current = { type: 'crop', id, start, entry: cropping, started: false, handle: handle === 'rotate' ? undefined : handle };
    } else {
      const handle = textEditing ? undefined : handleAt(position, event.pointerType)?.name;
      const clicked = handle ? undefined : hitObject(start, index, visible, open, selection, project.width, scale, event.pointerType === 'touch');
      if (!handle && !clicked) {
        const original = highlighted.filter(item => editable(item, 'group')).map(item => item.object.id);
        drag.current = { type: 'marquee', id, start, original, extend: event.shiftKey };
      } else {
        let ids = selection;
        if (clicked) {
          const clickedId = clicked.object.id;
          if (event.shiftKey && selection.includes(clickedId)) {
            onSelect(selection.filter(selected => selected !== clickedId));
            return;
          }
          const ordinary = highlighted.filter(item => editable(item, 'group')).map(item => item.object.id);
          ids = !editable(clicked, 'group') ? [clickedId] : event.shiftKey ? normalizedIds(project.objects, [...ordinary, clickedId])
            : ordinary.includes(clickedId) ? ordinary : [clickedId];
          onSelect(ids);
        }
        const moving = movableSelection(normalizedIds(project.objects, ids).flatMap((key) => {
          const entry = index.get(key);
          return entry?.visible ? [entry] : [];
        }));
        if (!moving.length) return;
        const type = handle === 'rotate' ? 'rotate' : handle ? 'resize' : 'move';
        if (moving.some(item => !editable(item, type))) return;
        const frames = Object.fromEntries(moving.map(item => [item.object.id, geometry(item.world)]));
        const visual = moving.map(inkFrame);
        const proportional = moving.some(({ object }) => object.protection === 'watermark' || object.kind === 'image' || object.kind === 'component');
        drag.current = {
          type, id, start, frames, visual,
          frame: moving.length === 1 ? geometry(proportional ? visual[0] : moving[0].world) : asGeometry(unionBounds(visual)),
          lineIds: new Set(moving.filter(item => item.object.kind === 'line').map(item => item.object.id)),
          proportional,
          handle: handle === 'rotate' ? undefined : handle,
          anchors: guideAnchors(project, index, visible, open, ids), snaps: {}, started: false,
        };
      }
    }
    workspace.current?.setPointerCapture(id);
    setDragType(drag.current.type);
  }

  function applyPointer(event: ReactPointerEvent<HTMLDivElement>) {
    const position = local(event);
    if (event.pointerType === 'touch' && touchPoints.current.has(event.pointerId)) touchPoints.current.set(event.pointerId, position);
    const pinching = pinch.current;
    if (pinching) {
      const a = touchPoints.current.get(pinching.ids[0]);
      const b = touchPoints.current.get(pinching.ids[1]);
      if (a && b) {
        const factor = distance(a, b) / pinching.distance;
        const middle = midpoint(a, b);
        if (pinching.crop) {
          const entry = pinching.crop;
          const anchor = cropPoint(relative(pinching.center), entry);
          const next = cropPoint(relative(middle), entry);
          const source = zoomImageSource(entry.object, limit(entry.object.source.scale * factor, .0001, 10000), anchor);
          source.x += next.x - anchor.x;
          source.y += next.y - anchor.y;
          onCropChange?.(entry.object.id, () => ({ ...entry.object, source }));
        } else onViewport(fitViewport(pinching.original, pinching.original.zoom * factor, pinching.center, middle, origin));
      }
      return;
    }
    const active = drag.current;
    if (!active) {
      if (event.pointerType === 'touch' || (!hoverAllowed && !cropping)) return;
      const currentHandle = handleAt(position, event.pointerType)?.name;
      setHandleHover(currentHandle);
      const id = currentHandle || cropping ? undefined : hitObject(relative(position), index, visible, open, selection, project.width, scale)?.object.id;
      if (id && !selection.includes(id)) {
        setHover(previous => previous?.id === id && previous.visible ? previous : { id, visible: true });
      } else {
        setHover(previous => previous?.visible ? { ...previous, visible: false } : previous);
      }
      return;
    }
    if (active.id !== event.pointerId) return;
    if (active.type === 'pan') {
      onViewport({ ...active.saved, x: active.saved.x + position.x - active.start.x, y: active.saved.y + position.y - active.start.y });
      return;
    }
    const at = relative(position);
    const moved = distance(active.start, at) * scale >= 2;
    if (active.type === 'marquee') {
      const box = boxFromPoints(active.start, at);
      const ids = moved ? [...index.values()].flatMap((entry) => {
        if (!entry.visible || !editable(entry, 'group') || (entry.object.kind === 'component' && entry.object.children.length)) return [];
        return frameIntersectsBox(inkFrame(entry), box) ? [targetId(entry, open, selection)] : [];
      }) : [];
      const selected = normalizedIds(project.objects, active.extend ? [...active.original, ...ids] : ids);
      setMarquee(moved ? box : undefined);
      setMarqueeIds(selected);
      return selected;
    }
    if (!active.started) {
      if (!moved) return;
      onStart();
      active.started = true;
    }
    if (active.type === 'crop') applyCropGesture(active, at);
    else {
      active.last = at;
      applyTransform(active, at, event.shiftKey, event.altKey);
    }
  }

  function finishPointer(event: ReactPointerEvent<HTMLDivElement>, canceled = false) {
    const active = drag.current;
    if (active?.id === event.pointerId) {
      if (!canceled) {
        const ids = applyPointer(event);
        if (active.type === 'marquee' && ids) onSelect(ids);
      }
      clearGesture(canceled);
    }
    touchPoints.current.delete(event.pointerId);
    if (pinch.current?.ids.includes(event.pointerId)) {
      if (pinch.current.crop) {
        if (canceled) onCancel();
        else onCommit();
      } else if (canceled) onViewport(pinch.current.original);
      pinch.current = null;
    }
  }

  function doubleClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (preview || textEditing || cropping) return;
    const object = hitObject(relative(local(event)), index, visible, open, selection, project.width, scale)?.object;
    if (object?.kind === 'text' && object.binding?.kind === 'quote') onEditCopy();
  }

  const active = drag.current;
  const transform = active && active.type !== 'crop' && 'started' in active ? active : undefined;
  const translating = transform?.type === 'move' && transform.started;
  const displayTargets = textEditing || marquee || translating || dragType === 'pan' ? [] :
    transform?.type === 'resize' ? targets.filter(target => target.name === transform.handle) :
    transform?.type === 'rotate' ? targets.filter(target => target.name === 'rotate') :
    active?.type === 'crop' && active.started ? targets.filter(target => target.name === active.handle) : targets;
  const context = textEditing ? 'editing' : translating ? 'drag' : dragType ?? (highlighted.length ? 'selected' : hover?.visible ? 'hover' : 'idle');
  const cursor = (textEditing || space) ? undefined : targets.find(target => target.name === (transform?.type === 'resize' ? transform.handle : handleHover))?.cursor;
  const labelBounds: Box[] = [];
  const snapPoints: Point[] = [];

  function drawLabel(value: number, at: Point, normal: Point) {
    const label = String(Number(value.toFixed(1)));
    const w = label.length * 6.4 + 10;
    const h = 17;
    const candidates = [0, 18, -18].map(t => ({
      x: limit(at.x + normal.x * t - w / 2, 4, size.width - w - 4),
      y: limit(at.y + normal.y * t - h / 2, 4, size.height - h - 4),
    }));
    const place = candidates.find(({ x, y }) => labelBounds.every(box => x + w + 2 < box.left || box.right + 2 < x || y + h + 2 < box.top || box.bottom + 2 < y));
    if (!place) return null;
    const { x, y } = place;
    labelBounds.push({ left: x, top: y, right: x + w, bottom: y + h });
    return <g className="lf-measure" data-measure-value={label}>
      <rect x={x} y={y} width={w} height={h} rx={2} fill={guideStroke.color} stroke={haloAt({ x: x + w / 2, y: y + h / 2 }, guideStroke)} />
      <text x={x + w / 2} y={y + h / 2} dy=".35em" textAnchor="middle" fill="var(--measure-text, #151515)" className="lf-guide-label">{label}</text>
    </g>;
  }

  function drawMeasure(from: Point, to: Point, value: number, normal: Point) {
    const mark = (point: Point, side: number) => ({ x: point.x + normal.x * side, y: point.y + normal.y * side });
    return <>
      <OverlayLine from={from} to={to} haloAt={haloAt} stroke={guideStroke} dpr={dpr} />
      {[from, to].map((point, tick) => <OverlayLine key={tick} from={mark(point, -3)} to={mark(point, 3)} haloAt={haloAt} stroke={guideStroke} dpr={dpr} />)}
      {drawLabel(value, mark(midpoint(from, to), 12), normal)}
    </>;
  }

  function drawGuide(guide: Guide, index: number) {
    if (guide.kind === 'align') {
      const onLine = (position: number) => absolute(guide.axis === 'x' ? { x: guide.at, y: position } : { x: position, y: guide.at });
      return <g key={index} data-testid="snap-guide" data-guide-kind="align" data-guide-scope={guide.scope}>
        {unmeasuredAlignment(guide, guides, scale).map(({ from, to }, segment) => <OverlayLine key={segment}
          from={onLine(from)} to={onLine(to)} haloAt={haloAt} stroke={guideStroke} dashed={guide.scope === 'artboard-center'} dpr={dpr} />)}
      </g>;
    }
    if (guide.kind === 'point') {
      const at = absolute(guide.point);
      if (snapPoints.some(other => distance(other, at) < 6)) return null;
      snapPoints.push(at);
      return <g key={index} data-testid="snap-point">
        <OverlayLine from={{ x: at.x - 2.5, y: at.y }} to={{ x: at.x + 2.5, y: at.y }} haloAt={haloAt} stroke={guideStroke} dpr={dpr} />
        <OverlayLine from={{ x: at.x, y: at.y - 2.5 }} to={{ x: at.x, y: at.y + 2.5 }} haloAt={haloAt} stroke={guideStroke} dpr={dpr} />
      </g>;
    }
    const horizontal = guide.axis === 'x';
    const from = absolute(horizontal ? { x: guide.from, y: guide.cross } : { x: guide.cross, y: guide.from });
    const to = absolute(horizontal ? { x: guide.to, y: guide.cross } : { x: guide.cross, y: guide.to });
    return <g key={index} data-testid="snap-guide" data-guide-kind="gap">
      {drawMeasure(from, to, guide.to - guide.from, horizontal ? { x: 0, y: -1 } : { x: 1, y: 0 })}
    </g>;
  }

  function drawHandle(target: HandleTarget) {
    const { name, stem } = target;
    const { x, y } = target.at;
    const halo = haloAt(target.at, selectionStroke);
    const paint = { fill: '#fff', stroke: selectionStroke.color, strokeWidth: 1, className: 'lf-overlay-stroke' };
    const under = { fill: 'none', stroke: halo, strokeWidth: 2.5, strokeOpacity: .9 };
    const metadata = { className: 'lf-handle', 'data-handle': name, 'data-desktop-target': desktopHit, 'data-touch-target': touchHit };
    if (name === 'rotate' && stem) {
      return <g key={name} {...metadata}>
        <OverlayLine from={stem} to={target.at} haloAt={haloAt} stroke={selectionStroke} dpr={dpr} />
        {halo && <circle data-halo cx={x} cy={y} r={3} {...under} />}
        <circle cx={x} cy={y} r={3} {...paint} />
      </g>;
    }
    const horizontal = name === 'n' || name === 's';
    const vertical = name === 'e' || name === 'w';
    const w = horizontal ? 8 : vertical ? 4 : 6;
    const h = horizontal ? 4 : vertical ? 8 : 6;
    const geometry = { x: pixelCenter(x, dpr) - w / 2, y: pixelCenter(y, dpr) - h / 2, width: w, height: h, rx: .6 };
    const rotation = group?.rotation ? `rotate(${group.rotation} ${x} ${y})` : undefined;
    return <g key={name} {...metadata} transform={rotation}>
      {halo && <rect data-halo {...geometry} {...under} />}
      <rect {...geometry} {...paint} />
    </g>;
  }

  function drawDimensions() {
    if (transform?.type !== 'resize' || !transform.started || !transform.handle || !group) return null;
    const axes = directions[transform.handle];
    const editingFrame = single?.world ?? group;
    const points = frameCorners(editingFrame).map(absolute);
    const widthSide = axes.y < 0 ? 0 : 2;
    const heightSide = axes.x < 0 ? 3 : 1;
    return <g data-testid="resize-dimensions">
      {[axes.x && widthSide, axes.y && heightSide].map((side, axis) => {
        if (!(axis === 0 ? axes.x : axes.y)) return null;
        const normal = rotatePoint({ x: 0, y: -1 }, editingFrame.rotation + side * 90);
        const moveOut = (point: Point) => ({ x: point.x + normal.x * 10, y: point.y + normal.y * 10 });
        return <g key={axis} data-dimension={axis === 0 ? 'width' : 'height'}>
          {drawMeasure(moveOut(points[side]), moveOut(points[(side + 1) % 4]), axis === 0 ? editingFrame.w : editingFrame.h, normal)}
        </g>;
      })}
    </g>;
  }

  function drawOverflow(entry: SceneEntry) {
    const points = frameCorners(entry.world).map(absolute);
    const at = points[2];
    const badge = { x: Math.min(size.width - 16, Math.max(16, at.x - 10)), y: Math.min(size.height - 16, Math.max(16, at.y - 10)) };
    return <g key={entry.object.id} data-testid="overflow-frame">
      <Outline points={points} haloAt={haloAt} stroke={warningStroke} dashed dpr={dpr} />
      <circle cx={badge.x} cy={badge.y} r={7} fill={warningStroke.color} stroke={haloAt(badge, warningStroke)} />
      <text x={badge.x} y={badge.y + 3.5} textAnchor="middle" fill="#151515" className="lf-guide-label">!</text>
    </g>;
  }

  const marqueeFrame = marquee ? frameCorners(asGeometry(marquee)).map(absolute) : [];
  const sourceFrame = cropping && imageSourceFrame(cropping.object);
  const sourceCorners = cropping && sourceFrame ? frameCorners(contentFrame(cropping, boxOf(sourceFrame))).map(absolute) : undefined;
  return <div ref={workspace} className="lf-workspace" data-testid="lineform-workspace" data-preview={preview} data-pointer-focus={pointerFocus} data-cursor={space ? 'pan' : dragType}
    data-surround={preview ? 'solid' : surroundStyle} data-cropping={!!cropping}
    style={{ backgroundColor: `rgb(${surround} ${surround} ${surround})`, cursor,
      '--lf-surround-ink': surround < 130 ? '#ffffff21' : '#00000021' } as CSSProperties}
    tabIndex={preview ? -1 : 0} aria-label="艺术画板" aria-busy={!paintReady}
    onPointerDown={pointerDown} onPointerMove={applyPointer} onPointerUp={event => finishPointer(event)}
    onPointerCancel={event => finishPointer(event, true)} onLostPointerCapture={event => {
      if (drag.current?.id === event.pointerId) clearGesture(true);
      if (pinch.current?.ids.includes(event.pointerId) && !event.currentTarget.hasPointerCapture(event.pointerId)) finishPointer(event, true);
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) touchPoints.current.delete(event.pointerId);
    }} onPointerLeave={clearHover} onBlur={() => setPointerFocus(false)} onDoubleClick={doubleClick}>
    <canvas ref={canvas} data-testid="lineform-artwork" className="lf-artwork" role="img" aria-label="当前排版作品"
      style={{ visibility: paintReady ? 'visible' : 'hidden' }} />
    <div className="lf-artboard-frame" data-testid="lineform-artboard-frame" aria-hidden="true"
      style={{ left: offset.x, top: offset.y, width, height, borderColor: surround > 145 ? '#0003' : '#fff3' }} />
    {!preview && paintReady && <svg className="lf-artboard-overlay" data-testid="lineform-overlay" data-overlay-context={context} aria-hidden="true" width={size.width} height={size.height}>
      {[...index.values()].filter(item => item.visible && overflow.includes(item.object.id)).map(drawOverflow)}
      {shownHover && <g key={shownHover.object.id} className="lf-hover-outline" data-testid="hover-outline" data-visible={hoverAllowed && hover?.visible}>
        <Outline points={frameCorners(expandedFrame(inkFrame(shownHover), 3 / scale)).map(absolute)} haloAt={haloAt} stroke={selectionStroke} dpr={dpr} />
      </g>}
      <g className="lf-selection" data-testid="object-selection">
        {!cropping && !translating && !transform && highlighted.filter(item => !movable.includes(item) || movable.length > 1 || marquee).map(item => <g key={item.object.id} opacity={movable.length > 1 || marquee ? .58 : 1}>
          <Outline points={frameCorners(expandedFrame(inkFrame(item), 3 / scale)).map(absolute)} haloAt={haloAt} stroke={selectionStroke} dpr={dpr} />
        </g>)}
        {!marquee && handleFrame && <Outline points={selectedFrame} haloAt={haloAt} stroke={selectionStroke} dpr={dpr} />}
      </g>
      {sourceCorners && <g data-testid="crop-source-outline" opacity={.8}>
        <Outline points={sourceCorners} haloAt={haloAt} stroke={guideStroke} dashed dpr={dpr} />
      </g>}
      {displayTargets.map(drawHandle)}
      {marquee && <g data-testid="marquee">
        <polygon points={marqueeFrame.map(point => `${point.x},${point.y}`).join(' ')} fill={selectionStroke.color} fillOpacity={0.1} />
        <Outline points={marqueeFrame} haloAt={haloAt} stroke={selectionStroke} dashed dpr={dpr} />
      </g>}
      {!textEditing && guides.map(drawGuide)}
      {!textEditing && drawDimensions()}
    </svg>}
  </div>;
}

export default Artboard;
