import type { AssetObject, ColorRole, Geometry, Ink } from './model';
import { rotatePoint, type Point } from './guides';
import presetImages from 'virtual:lineform-preset-images';

type ImageSize = Pick<Geometry, 'w' | 'h'>;
type RasterSize = { width: number; height: number };
type RasterBounds = Pick<Geometry, 'x' | 'y' | 'w' | 'h'>;

export interface ImageSource {
  x: number;
  y: number;
  scale: number;
}

export interface ImageAsset {
  id: string;
  name: string;
  path: string;
  thumbnail: string;
  width: number;
  height: number;
  category: 'opaque' | 'transparent';
  alphaBounds: RasterBounds | null;
}

export interface EmbeddedImage {
  id: string;
  name: string;
  original: string;
}

export type ImageTreatment =
  | { mode: 'none' }
  | { mode: 'grayscale'; strength: number }
  | { mode: 'duotone'; shadow: ColorRole; highlight: ColorRole }
  | { mode: 'tint'; ink: Ink };

type PaletteInks = Record<ColorRole, string>;
type RGB = [number, number, number];
type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp';
export type DrawableImage = ImageBitmap | HTMLCanvasElement;

interface DecodedImage {
  bitmap: ImageBitmap;
  pixels?: ImageData;
}

interface AlphaMask {
  stride: number;
  words: Uint32Array;
}

interface AlphaCoverage {
  bounds: RasterBounds | null;
  mask?: AlphaMask;
}

interface InspectedImage {
  id: string;
  name: string;
  original: Blob;
  preview: Blob;
  digest: string;
  category: ImageAsset['category'];
  alpha: AlphaCoverage;
  decoded: DecodedImage;
}

interface SessionImage {
  asset: ImageAsset;
  original: Blob;
  digest: string;
}

interface CacheEntry<T> {
  result: Promise<T>;
  pixels: number;
}

const roles = new Set<string>(['background', 'text', 'emphasis']);
const hexColor = /^#[\da-f]{6}$/i;
const sessionId = /^session:[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const presetById = new Map(presetImages.map((asset) => [asset.id, asset]));
const session = new Map<string, SessionImage>();
const decodedCache = new Map<string, CacheEntry<DecodedImage>>();
const processedCache = new Map<string, CacheEntry<DrawableImage>>();
const drawableAlpha = new WeakMap<DrawableImage, AlphaCoverage>();
const sourceAlpha = new Map<string, AlphaCoverage>();
const tintAlpha = new Map<string, AlphaCoverage>();

export function imageCatalog(): ImageAsset[] {
  return [...presetImages, ...Array.from(session.values(), ({ asset }) => asset)];
}

export function getImageAsset(id: string): ImageAsset | undefined {
  return presetById.get(id) ?? session.get(id)?.asset;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isImageSource(value: unknown): value is ImageSource {
  return record(value) && typeof value.x === 'number' && Number.isFinite(value.x) &&
    typeof value.y === 'number' && Number.isFinite(value.y) &&
    typeof value.scale === 'number' && Number.isFinite(value.scale) && value.scale > 0;
}

export function migrateImageSource(frame: ImageSize, raster: RasterSize, crop: {
  fit: 'cover' | 'contain'; cropX: number; cropY: number; cropZoom: number;
}): ImageSource {
  const horizontal = frame.w / raster.width;
  const vertical = frame.h / raster.height;
  const scale = (crop.fit === 'cover' ? Math.max(horizontal, vertical) : Math.min(horizontal, vertical)) * crop.cropZoom;
  return { x: (frame.w - raster.width * scale) * crop.cropX, y: (frame.h - raster.height * scale) * crop.cropY, scale };
}

export function fitImageSource(frame: ImageSize, raster: RasterSize, fit: 'cover' | 'contain' = 'cover'): ImageSource {
  return migrateImageSource(frame, raster, { fit, cropX: .5, cropY: .5, cropZoom: 1 });
}

export function scaleImageSource(object: Pick<AssetObject, 'source'>, factor: number): ImageSource {
  const { x, y, scale } = object.source;
  return { x: x * factor, y: y * factor, scale: scale * factor };
}

export function sourceAfterApertureChange(object: AssetObject, next: Geometry): ImageSource {
  // Both centers are in the parent's frame, including when the image is nested.
  const betweenCenters = rotatePoint({
    x: next.x + next.w / 2 - object.x - object.w / 2,
    y: next.y + next.h / 2 - object.y - object.h / 2,
  }, -object.rotation);
  return {
    x: object.source.x - betweenCenters.x + (next.w - object.w) / 2,
    y: object.source.y - betweenCenters.y + (next.h - object.h) / 2,
    scale: object.source.scale,
  };
}

export function zoomImageSource(object: AssetObject, scale: number, anchor: Point = { x: object.w / 2, y: object.h / 2 }): ImageSource {
  const factor = scale / object.source.scale;
  return { x: anchor.x + (object.source.x - anchor.x) * factor, y: anchor.y + (object.source.y - anchor.y) * factor, scale };
}

export function imageSourceFrame(object: AssetObject, raster: RasterSize | undefined = getImageAsset(object.assetId)): Geometry | undefined {
  if (!raster) return undefined;
  const { x, y, scale } = object.source;
  return { x, y, w: raster.width * scale, h: raster.height * scale, rotation: 0 };
}

/** Aperture-local bounds of the clipped, nontransparent portion of the source. */
export function imageVisibleBounds(object: AssetObject, source?: DrawableImage): Geometry | undefined {
  const raster = getImageAsset(object.assetId);
  const coverage = (source && drawableAlpha.get(source)) ??
    (object.treatment.mode === 'tint' ? tintAlpha.get(object.assetId) : undefined) ?? sourceAlpha.get(object.assetId);
  let alpha = coverage ? coverage.bounds : raster?.alphaBounds;
  if (!alpha) return undefined;
  const { x, y, scale } = object.source;
  if (coverage?.mask) {
    const left = Math.max(alpha.x, Math.floor(-x / scale));
    const top = Math.max(alpha.y, Math.floor(-y / scale));
    const right = Math.min(alpha.x + alpha.w, Math.ceil((object.w - x) / scale));
    const bottom = Math.min(alpha.y + alpha.h, Math.ceil((object.h - y) / scale));
    if (right <= left || bottom <= top) return undefined;
    if (left !== alpha.x || top !== alpha.y || right !== alpha.x + alpha.w || bottom !== alpha.y + alpha.h) {
      alpha = croppedAlpha(coverage.mask, left, top, right, bottom);
      if (!alpha) return undefined;
    }
  }
  const left = Math.max(0, x + alpha.x * scale);
  const top = Math.max(0, y + alpha.y * scale);
  const right = Math.min(object.w, x + (alpha.x + alpha.w) * scale);
  const bottom = Math.min(object.h, y + (alpha.y + alpha.h) * scale);
  if (right <= left || bottom <= top) return undefined;
  return { x: left, y: top, w: right - left, h: bottom - top, rotation: 0 };
}

function croppedAlpha({ words, stride }: AlphaMask, left: number, top: number, right: number, bottom: number): RasterBounds | undefined {
  // Clear pixels outside the crop in its first and last 32-pixel alpha words.
  const firstWord = left >>> 5;
  const lastWord = (right - 1) >>> 5;
  const startMask = -1 << (left & 31);
  const endMask = 0xFFFFFFFF >>> (31 - ((right - 1) & 31));
  let minX = right;
  let maxX = -1;
  let minY = bottom;
  let maxY = -1;
  for (let y = top; y < bottom; y++) {
    for (let word = firstWord; word <= lastWord; word++) {
      let bits = words[y * stride + word];
      if (word === firstWord) bits &= startMask;
      if (word === lastWord) bits &= endMask;
      if (!bits) continue;
      minX = Math.min(minX, word * 32 + 31 - Math.clz32(bits & -bits));
      maxX = Math.max(maxX, word * 32 + 31 - Math.clz32(bits));
      minY = Math.min(minY, y);
      maxY = y;
    }
  }
  if (maxX < 0) return undefined;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function isRole(value: unknown): value is ColorRole {
  return typeof value === 'string' && roles.has(value);
}

export function isImageTreatment(value: unknown): value is ImageTreatment {
  if (!record(value)) return false;
  switch (value.mode) {
    case 'none': return true;
    case 'grayscale': return typeof value.strength === 'number' && value.strength >= 0 && value.strength <= 1;
    case 'duotone': return isRole(value.shadow) && isRole(value.highlight) && value.shadow !== value.highlight;
    case 'tint': return record(value.ink) && (Object.hasOwn(value.ink, 'role')
      ? isRole(value.ink.role) && !Object.hasOwn(value.ink, 'hex')
      : typeof value.ink.hex === 'string' && hexColor.test(value.ink.hex));
    default: return false;
  }
}

function luminance(r: number, g: number, b: number) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function channels(hex: string): RGB {
  const value = Number.parseInt(hex.slice(1), 16);
  return [value >> 16 & 255, value >> 8 & 255, value & 255];
}

function relativeLuminance(hex: string) {
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = channels(hex);
  return luminance(linear(r), linear(g), linear(b));
}

export function defaultDuotone(palette: PaletteInks): Extract<ImageTreatment, { mode: 'duotone' }> {
  const backgroundDark = relativeLuminance(palette.background) < relativeLuminance(palette.text);
  return { mode: 'duotone', shadow: backgroundDark ? 'background' : 'text', highlight: backgroundDark ? 'text' : 'background' };
}

function canvasFor(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('浏览器无法创建图像画布。');
  return { canvas, context };
}

function pixelsFor(decoded: DecodedImage) {
  if (!decoded.pixels) {
    const { bitmap } = decoded;
    const { context } = canvasFor(bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    decoded.pixels = context.getImageData(0, 0, bitmap.width, bitmap.height);
  }
  return decoded.pixels;
}

async function mimeFor(blob: Blob): Promise<ImageMime | undefined> {
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  const signature = String.fromCharCode(...bytes);
  if (signature.startsWith('RIFF') && signature.slice(8, 12) === 'WEBP') return 'image/webp';
}

async function thumbFor(bitmap: ImageBitmap) {
  const scale = Math.min(1, 240 / Math.max(bitmap.width, bitmap.height));
  const { canvas, context } = canvasFor(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => {
    if (result) resolve(result);
    else reject(new Error('无法生成图像预览。'));
  }, 'image/webp', 0.86));
}

function scanAlpha(data: Uint8ClampedArray, width: number, height: number) {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  let transparent = false;
  let covered = 0;
  const stride = Math.ceil(width / 32);
  const words = new Uint32Array(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0, index = (y * width) * 4 + 3; x < width; x++, index += 4) {
      const alpha = data[index];
      transparent ||= alpha !== 255;
      if (alpha) {
        words[y * stride + (x >>> 5)] |= 1 << (x & 31);
        covered++;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = y;
      }
    }
  }
  const bounds = right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
  const alpha: AlphaCoverage = { bounds, mask: bounds && covered < bounds.w * bounds.h ? { stride, words } : undefined };
  return { transparent, alpha };
}

async function inspectImage(blob: Blob, id: string, name: string, expectedMime?: string): Promise<InspectedImage> {
  const mime = await mimeFor(blob);
  if (!mime || (expectedMime && expectedMime !== mime)) {
    throw new Error(`无法识别图像「${name}」。请选择有效的 PNG、JPEG 或 WebP 文件。`);
  }
  const original = blob.slice(0, blob.size, mime);
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(original, { imageOrientation: 'from-image' });
    const decoded = { bitmap };
    const { data, width, height } = pixelsFor(decoded);
    const { transparent, alpha } = scanAlpha(data, width, height);
    const [preview, digest] = await Promise.all([
      thumbFor(bitmap),
      original.arrayBuffer().then((bytes) => crypto.subtle.digest('SHA-256', bytes)).then((hash) =>
        Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')),
    ]);
    return { id, name, digest, original, preview, category: transparent ? 'transparent' : 'opaque', alpha, decoded };
  } catch {
    bitmap?.close();
    throw new Error(`无法解码图像「${name}」。请检查文件或重新导出图像。`);
  }
}

function cacheImage<T>(cache: Map<string, CacheEntry<T>>, key: string, pixels: number, create: () => Promise<T>) {
  const existing = cache.get(key);
  if (existing) {
    cache.delete(key);
    cache.set(key, existing);
    return existing.result;
  }
  const result = create();
  const entry = { result, pixels };
  cache.set(key, entry);
  let total = [...cache.values()].reduce((sum, item) => sum + item.pixels, 0);
  for (const [oldest, item] of cache) {
    if (oldest === key || (cache.size <= 12 && total <= 24_000_000)) break;
    cache.delete(oldest);
    total -= item.pixels;
  }
  void result.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
  return result;
}

function registerImages(images: InspectedImage[]) {
  for (const candidate of images) {
    const existing = session.get(candidate.id);
    if (existing && existing.digest !== candidate.digest) {
      throw new Error(`项目中的图像「${candidate.name}」和工作台中的素材使用了同一个编号。`);
    }
  }
  const entries: { image: SessionImage; decoded: DecodedImage; alpha: AlphaCoverage }[] = [];
  const urls: string[] = [];
  function objectUrl(blob: Blob) {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return url;
  }
  try {
    for (const { id, name, original, preview, category, alpha, decoded, digest } of images) {
      if (session.has(id)) {
        decoded.bitmap.close();
        continue;
      }
      const { width, height } = decoded.bitmap;
      const asset: ImageAsset = { id, name, width, height, category, alphaBounds: alpha.bounds, path: objectUrl(original), thumbnail: objectUrl(preview) };
      entries.push({ image: { asset, original, digest }, decoded, alpha });
    }
  } catch (error) {
    urls.forEach((url) => URL.revokeObjectURL(url));
    throw error;
  }
  for (const { image, decoded, alpha } of entries) {
    const { id, width, height } = image.asset;
    session.set(id, image);
    drawableAlpha.set(decoded.bitmap, alpha);
    sourceAlpha.set(id, alpha);
    void cacheImage(decodedCache, id, width * height, () => Promise.resolve(decoded));
  }
}

export async function importImage(file: File): Promise<ImageAsset> {
  const id = `session:${crypto.randomUUID()}`;
  const candidate = await inspectImage(file, id, file.name.trim() ? file.name : '导入图像');
  try {
    registerImages([candidate]);
  } catch (error) {
    candidate.decoded.bitmap.close();
    throw error;
  }
  return session.get(id)!.asset;
}

function originalData(blob: Blob) {
  const reader = new FileReader();
  return new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法保存导入图像的原始内容。'));
    reader.readAsDataURL(blob);
  });
}

export async function embedImages(ids: Iterable<string>): Promise<EmbeddedImage[]> {
  const embedded: EmbeddedImage[] = [];
  for (const id of [...new Set(ids)].sort()) {
    const entry = session.get(id);
    if (entry) embedded.push({ id, name: entry.asset.name, original: await originalData(entry.original) });
    else if (!presetById.has(id)) throw new Error(`找不到素材「${id}」。`);
  }
  return embedded;
}

function unpackOriginal(source: string, name: string) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Z\da-z+/]+={0,2})$/.exec(source);
  if (!match || match[2].length % 4 !== 0) throw new Error(`项目中的图像「${name}」数据无效。`);
  const binary = atob(match[2]);
  const buffer = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) buffer[index] = binary.charCodeAt(index);
  return { blob: new Blob([buffer], { type: match[1] }), mime: match[1] };
}

export async function restoreImages(value: unknown, requiredIds: Iterable<string>): Promise<void> {
  const supplied = value === undefined ? [] : value;
  const required = new Set(Array.from(requiredIds).filter((id) => !presetById.has(id)));
  if (!Array.isArray(supplied)) throw new Error('项目中的图像目录无效。');
  const embedded = new Map<string, EmbeddedImage>();
  for (const image of supplied) {
    if (!record(image) || typeof image.id !== 'string' || !sessionId.test(image.id) || embedded.has(image.id) ||
        !required.has(image.id) || typeof image.name !== 'string' || !image.name.trim() || typeof image.original !== 'string') {
      throw new Error('项目中的图像编号或嵌入数据无效。');
    }
    embedded.set(image.id, { id: image.id, name: image.name, original: image.original });
  }
  for (const id of required) {
    if (!embedded.has(id)) throw new Error(`项目缺少图像素材「${id}」。`);
  }
  const inspected: InspectedImage[] = [];
  try {
    for (const entry of embedded.values()) {
      const { blob, mime } = unpackOriginal(entry.original, entry.name);
      inspected.push(await inspectImage(blob, entry.id, entry.name, mime));
    }
    registerImages(inspected);
  } catch (error) {
    inspected.forEach(({ decoded }) => decoded.bitmap.close());
    throw error;
  }
}

async function decodeAsset(asset: ImageAsset): Promise<DecodedImage> {
  try {
    let source = session.get(asset.id)?.original;
    if (!source) {
      const response = await fetch(asset.path);
      if (!response.ok) throw new Error(String(response.status));
      source = await response.blob();
    }
    const decoded = { bitmap: await createImageBitmap(source, { imageOrientation: 'from-image' }) };
    let alpha = sourceAlpha.get(asset.id);
    if (!alpha) {
      alpha = { bounds: asset.alphaBounds };
      if (asset.category === 'transparent' && asset.alphaBounds) {
        const { data, width, height } = pixelsFor(decoded);
        alpha = scanAlpha(data, width, height).alpha;
      }
      sourceAlpha.set(asset.id, alpha);
    }
    drawableAlpha.set(decoded.bitmap, alpha);
    return decoded;
  } catch {
    throw new Error(`无法读取素材「${asset.name}」。请重新选择素材。`);
  }
}

type PixelMapping = (target: Uint8ClampedArray, offset: number, light: number) => void;

function treatmentFor(treatment: ImageTreatment, palette: PaletteInks): { key: string; map: PixelMapping } | undefined {
  if (treatment.mode === 'none') return undefined;
  if (treatment.mode === 'grayscale') {
    const { strength } = treatment;
    if (strength === 0) return undefined;
    return { key: `gray:${strength}`, map: (data, index, light) => {
      data[index] += (light - data[index]) * strength;
      data[index + 1] += (light - data[index + 1]) * strength;
      data[index + 2] += (light - data[index + 2]) * strength;
    } };
  }
  if (treatment.mode === 'duotone') {
    const shadow = palette[treatment.shadow];
    const highlight = palette[treatment.highlight];
    const [r, g, b] = channels(shadow);
    const [rr, gg, bb] = channels(highlight);
    return { key: `duo:${shadow}:${highlight}`, map: (data, index, light) => {
      const ratio = light / 255;
      data[index] = r + (rr - r) * ratio;
      data[index + 1] = g + (gg - g) * ratio;
      data[index + 2] = b + (bb - b) * ratio;
    } };
  }
  const ink = 'role' in treatment.ink ? palette[treatment.ink.role] : treatment.ink.hex;
  const [r, g, b] = channels(ink);
  return { key: `tint:${ink}`, map: (data, index, light) => {
    data[index] = r;
    data[index + 1] = g;
    data[index + 2] = b;
    data[index + 3] *= light / 255;
  } };
}

export async function resolveImage(object: AssetObject, palette: PaletteInks): Promise<DrawableImage> {
  const asset = getImageAsset(object.assetId);
  if (!asset) throw new Error(`找不到素材「${object.assetId}」。`);
  const pixels = asset.width * asset.height;
  const decoded = await cacheImage(decodedCache, asset.id, pixels, () => decodeAsset(asset));
  const treatment = treatmentFor(object.treatment, palette);
  if (!treatment) return decoded.bitmap;
  return cacheImage(processedCache, JSON.stringify([asset.id, treatment.key]), pixels, async () => {
    const { width, height, data } = pixelsFor(decoded);
    const output = new Uint8ClampedArray(data);
    for (let offset = 0; offset < data.length; offset += 4) {
      if (data[offset + 3] === 0) continue;
      const light = luminance(data[offset], data[offset + 1], data[offset + 2]);
      treatment.map(output, offset, light);
    }
    const { canvas, context } = canvasFor(width, height);
    context.putImageData(new ImageData(output, width, height), 0, 0);
    let alpha = sourceAlpha.get(asset.id) ?? { bounds: asset.alphaBounds };
    if (object.treatment.mode === 'tint') {
      alpha = tintAlpha.get(asset.id) ?? scanAlpha(output, width, height).alpha;
      tintAlpha.set(asset.id, alpha);
    }
    drawableAlpha.set(canvas, alpha);
    return canvas;
  });
}

export function paintImageSource(ctx: CanvasRenderingContext2D, object: AssetObject, source: DrawableImage) {
  const frame = imageSourceFrame(object, source);
  if (frame) ctx.drawImage(source, frame.x, frame.y, frame.w, frame.h);
}

export function paintImage(ctx: CanvasRenderingContext2D, object: AssetObject, source: DrawableImage) {
  ctx.beginPath();
  ctx.rect(0, 0, object.w, object.h);
  ctx.clip();
  paintImageSource(ctx, object, source);
}
