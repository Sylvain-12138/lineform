import { baselineLabel } from './furnitureText';
import { frameBounds, frameIntersectsBox, pointInFrame, rotatePoint, type Box } from './guides';
import { imageSourceFrame, imageVisibleBounds, paintImage, paintImageSource, resolveImage } from './images';
import { lineSegments, lineVisualBounds, strokeFor } from './lines';
import { type ColorChannel, type LineObject, type Project, type TextObject } from './model';
import { contrast, inkValue, paletteFor, type Palette } from './palettes';
import { objectInk, sceneColors, sceneIndex, type SceneEntry } from './scene';
import { quotationFlow } from './templates';
import { drawText, ensureTextFonts, layoutText, type TextLayout } from './typography';

export interface RenderResult {
  overflow: string[];
  fitted: Record<string, { size: number; tracking: number }>;
  /** Ink measured in each leaf's unrotated coordinates, relative to its own top-left. */
  ink: Map<string, Box>;
}

type PaintOptions = { cropId?: string; isCurrent?: () => boolean };

export function contentFrame(entry: SceneEntry, box: Box) {
  const { world, scale, object } = entry;
  const w = (box.right - box.left) * scale;
  const h = (box.bottom - box.top) * scale;
  const offset = rotatePoint({ x: (box.left - object.w / 2) * scale + w / 2,
    y: (box.top - object.h / 2) * scale + h / 2 }, world.rotation);
  return { x: world.x + (world.w - w) / 2 + offset.x, y: world.y + (world.h - h) / 2 + offset.y, w, h, rotation: world.rotation };
}

export async function resolveResources(project: Project, index = sceneIndex(project.objects)) {
  const active = [...index.values()].filter((entry) => entry.visible && entry.opacity > 0).map((entry) => entry.object);
  const palette = paletteFor(project.palette);
  const [images] = await Promise.all([
    Promise.all(active.filter((object) => object.kind === 'image')
      .map(async (object) => [object.id, await resolveImage(object, palette)] as const)),
    ensureTextFonts(active.filter((object) => object.kind === 'text')),
  ]);
  return new Map(images);
}

function paintLine(ctx: CanvasRenderingContext2D, object: LineObject, width: number, ink: string) {
  ctx.beginPath();
  ctx.lineWidth = strokeFor(object, width);
  ctx.lineCap = 'butt';
  ctx.strokeStyle = ink;
  for (const { from, to } of lineSegments(object, width)) {
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
  }
  ctx.stroke();
}

function readable(wanted: string, backdrop: string, palette: Palette, threshold: number): string {
  if (contrast(wanted, backdrop) >= threshold) return wanted;
  return [palette.text, palette.background, palette.emphasis].reduce((best, color) =>
    contrast(color, backdrop) > contrast(best, backdrop) ? color : best, wanted);
}

function overlaps(first: SceneEntry, second: SceneEntry) {
  const a = frameBounds(first.world);
  const b = frameBounds(second.world);
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

type LeafInk = (entry: SceneEntry, channel: ColorChannel) => string;

function paintWatermark(ctx: CanvasRenderingContext2D, entry: SceneEntry & { object: TextObject }, entries: SceneEntry[],
  palette: Palette, color: string, ink: LeafInk) {
  const { object, world } = entry;
  const center = { x: world.x + world.w / 2, y: world.y + world.h / 2 };
  const fields = entries.filter((item) => item.visible && item.opacity > 0 && item.object.kind === 'rect' && overlaps(entry, item));
  const nearest = fields.slice().reverse().find((item) => pointInFrame(center, item.world));
  const backdrop = nearest ? ink(nearest, 'fill') : palette.background;
  const overArt = entries.some((item) => !item.object.protection && item.visible && item.opacity > 0 &&
    (item.object.kind === 'image' || item.object.kind === 'line' || item.object.kind === 'text' && !!item.object.text) && overlaps(entry, item));
  const crossesFields = fields.some((item) => item !== nearest && item.object.protection !== 'background');
  const outline = crossesFields || overArt || contrast(color, backdrop) < 4.5 ? {
    color: readable(backdrop, color, palette, 4.5), width: Math.max(2.5, object.h * 0.119),
  } : undefined;
  const inset = outline ? outline.width / 2 + 1 : 0;
  const x = object.align === 'right' ? object.w - inset : object.align === 'center' ? object.w / 2 : inset;
  return baselineLabel(ctx, object.text, object.style.font, object.h * 0.76, x, object.h * (object.baselineAnchor ?? .786),
    Math.max(1, object.w - 2 * inset), color, object.align, object.h * .024, outline);
}

const textLayouts = new WeakMap<TextObject, { key: string; layout: TextLayout }>();

function textLayout(ctx: CanvasRenderingContext2D, object: TextObject, project: Project): TextLayout {
  const key = `${project.templateId}/${project.quoteOrder.length}`;
  const last = textLayouts.get(object);
  if (last?.key === key) return last.layout;
  const layout = layoutText(ctx, object, quotationFlow(project.templateId, object, project.quoteOrder.length));
  textLayouts.set(object, { key, layout });
  return layout;
}

function prepareCanvas(canvas: HTMLCanvasElement, width: number, height: number) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器无法创建画布。');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

function emptyResult(): RenderResult {
  return { overflow: [], fitted: {}, ink: new Map() };
}

function paintScene(ctx: CanvasRenderingContext2D, project: Project, index: Map<string, SceneEntry>, images: Awaited<ReturnType<typeof resolveResources>>,
  clipped: boolean, options: PaintOptions): RenderResult {
  const result = emptyResult();
  const palette = paletteFor(project.palette);
  const colors = sceneColors(project.objects);
  const entries = [...index.values()];
  const board = { left: .001, top: .001, right: project.width - .001, bottom: project.height - .001 };
  const watermark = entries.find((entry) => entry.object.protection === 'watermark');
  const ordered = entries.filter((entry) => entry.object.protection !== 'watermark');
  if (watermark) ordered.push(watermark);
  const leafInk: LeafInk = (entry, channel) => inkValue(colors.get(entry.object.id + '/' + channel)?.group.ink
    ?? objectInk(entry.object, channel) ?? { role: channel === 'fill' ? 'background' : 'text' }, palette);
  const contrastInk = (entry: SceneEntry, ink: string) => {
    const anchor = entry.object.contrastWith ? index.get(entry.object.contrastWith) : undefined;
    return anchor?.object.kind === 'rect' && anchor.visible ? readable(ink, leafInk(anchor, 'fill'), palette, 3) : ink;
  };

  ctx.save();
  if (clipped) {
    ctx.beginPath();
    ctx.rect(0, 0, project.width, project.height);
    ctx.clip();
  }
  if (!entries.some((entry) => entry.object.protection === 'background' && entry.visible)) {
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, project.width, project.height);
  }

  for (const entry of ordered) {
    const { object, world, visible, opacity, scale } = entry;
    if (!visible || opacity <= 0 || object.kind === 'component') continue;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.translate(world.x + world.w / 2, world.y + world.h / 2);
    ctx.rotate(world.rotation * Math.PI / 180);
    ctx.scale(scale, scale);
    ctx.translate(-object.w / 2, -object.h / 2);

    if (object.kind === 'text') {
      const ink = leafInk(entry, 'ink');
      if (object.protection === 'watermark') result.ink.set(object.id, paintWatermark(ctx, { ...entry, object }, entries, palette, ink, leafInk));
      else {
        const layout = textLayout(ctx, object, project);
        result.fitted[object.id] = { size: layout.size * scale, tracking: object.style.tracking * layout.scale * scale };
        if (layout.ink) result.ink.set(object.id, layout.ink);
        if (layout.overflow && (!clipped || frameIntersectsBox(world, board) ||
          layout.ink && frameIntersectsBox(contentFrame(entry, layout.ink), board))) result.overflow.push(object.id);
        drawText(ctx, object, contrastInk(entry, ink), layout);
      }
    } else if (object.kind === 'image') {
      const image = images.get(object.id);
      if (image) {
        if (options.cropId === object.id && !clipped) {
          const source = imageSourceFrame(object, image);
          if (source) {
            ctx.save();
            ctx.globalAlpha *= .34;
            ctx.beginPath();
            ctx.rect(source.x, source.y, source.w, source.h);
            ctx.rect(0, 0, object.w, object.h);
            ctx.clip('evenodd');
            paintImageSource(ctx, object, image);
            ctx.restore();
          }
        }
        paintImage(ctx, object, image);
        const bounds = imageVisibleBounds(object, image);
        if (bounds) result.ink.set(object.id, { left: bounds.x, right: bounds.x + bounds.w, top: bounds.y, bottom: bounds.y + bounds.h });
      }
    } else if (object.kind === 'line') {
      paintLine(ctx, object, project.width, contrastInk(entry, leafInk(entry, 'ink')));
      result.ink.set(object.id, lineVisualBounds(object, project.width));
    } else {
      ctx.fillStyle = leafInk(entry, 'fill');
      if (object.radius > 0) {
        ctx.beginPath();
        ctx.roundRect(0, 0, object.w, object.h, Math.min(object.radius, object.w / 2, object.h / 2));
        ctx.fill();
      } else ctx.fillRect(0, 0, object.w, object.h);
    }
    ctx.restore();
  }
  ctx.restore();
  return result;
}

export async function paintProject(canvas: HTMLCanvasElement, project: Project, options: { scale?: number; isCurrent?: () => boolean } = {}) {
  const index = sceneIndex(project.objects);
  const sources = await resolveResources(project, index);
  if (options.isCurrent && !options.isCurrent()) return emptyResult();
  const ratio = options.scale ?? 1;
  const ctx = prepareCanvas(canvas, project.width * ratio, project.height * ratio);
  ctx.scale(canvas.width / project.width, canvas.height / project.height);
  return paintScene(ctx, project, index, sources, true, options);
}

interface ViewportPaint extends PaintOptions {
  width: number;
  height: number;
  x: number;
  y: number;
  scale: number;
  dpr: number;
  clipped: boolean;
}

export async function paintViewport(canvas: HTMLCanvasElement, project: Project, viewport: ViewportPaint) {
  const index = sceneIndex(project.objects);
  const sources = await resolveResources(project, index);
  if (viewport.isCurrent && !viewport.isCurrent()) return emptyResult();
  const ratio = Math.min(viewport.dpr, Math.sqrt(16_000_000 / (viewport.width * viewport.height)));
  const ctx = prepareCanvas(canvas, viewport.width * ratio, viewport.height * ratio);
  ctx.scale(canvas.width / viewport.width, canvas.height / viewport.height);
  ctx.translate(viewport.x, viewport.y);
  ctx.scale(viewport.scale, viewport.scale);
  return paintScene(ctx, project, index, sources, viewport.clipped, viewport);
}

export async function rasterize(project: Project, format: 'png' | 'jpeg') {
  const canvas = document.createElement('canvas');
  const { overflow } = await paintProject(canvas, project);
  if (overflow.length) throw new Error('有文字超出文本框。请调整排版、文本框或字号后再导出。');
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob?.type === `image/${format}`) resolve(blob);
      else reject(new Error('图片编码失败。请重试，或尝试另一种格式。'));
    }, `image/${format}`, format === 'jpeg' ? 0.96 : undefined);
  });
}

const thumbnailCache = new Map<string, Promise<string>>();
export function thumbnail(project: Project, key: string, maxDimension = 320) {
  const fingerprint = JSON.stringify([key, maxDimension, project.templateId, project.ratio, project.palette, project.calendar, project.objects]);
  const old = thumbnailCache.get(fingerprint);
  if (old) return old;
  const result = (async () => {
    const canvas = document.createElement('canvas');
    await paintProject(canvas, project, { scale: maxDimension / Math.max(project.width, project.height) });
    return canvas.toDataURL('image/webp', 0.9);
  })();
  thumbnailCache.set(fingerprint, result);
  if (thumbnailCache.size > 80) {
    const first = thumbnailCache.keys().next().value;
    if (first) thumbnailCache.delete(first);
  }
  void result.catch(() => thumbnailCache.delete(fingerprint));
  return result;
}
