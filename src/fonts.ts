import manifest from './artwork-fonts.json';
import coverage from './font-coverage.json';
import type { FontAsset } from './model';

const base = import.meta.env.BASE_URL;

export const fonts: FontAsset[] = manifest.map((font) => ({
  ...font,
  style: font.style === 'italic' ? 'italic' : 'normal',
  path: base + font.path,
  licensePath: base + font.licensePath,
}));
export const fontById = new Map(fonts.map((font) => [font.id, font]));

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const han = /[\p{Script=Han}\p{Script=Hangul}]/u;
const noInk = /^[\p{White_Space}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]$/u;
const emojiJoin = /\u200d/u;
const pictograph = /\p{Extended_Pictographic}/u;
const regionalIndicator = /\p{Regional_Indicator}/u;
const emojiModifier = /\p{Emoji_Modifier}/u;
const systemFamily = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", "Microsoft YaHei", "Yu Gothic", sans-serif';

export function splitGraphemes(text: string): string[] {
  return Array.from(graphemeSegmenter.segment(text), ({ segment }) => segment);
}

export function defaultArtworkFont(text: string): FontAsset {
  const id = kana.test(text) ? 'noto-serif-jp-regular' : han.test(text) ? 'source-han-serif-sc-light' : 'eb-garamond-regular';
  return fontById.get(id)!;
}

type GlyphData = { ranges: Uint32Array; variants: Map<number, Uint32Array> };
const decodedMaps = new Map<number, GlyphData>();
const mapIndices: Record<string, number> = coverage.faces;

function decodeRanges(packed: string): Uint32Array {
  const bytes = atob(packed);
  let cursor = 0;
  const readValue = () => {
    let byte = 0;
    let shift = 0;
    let value = 0;
    do {
      byte = bytes.charCodeAt(cursor++);
      value |= (byte & 127) << shift;
      shift += 7;
    } while (byte & 128);
    return value;
  };
  let end = -1;
  const pairs = [];
  while (cursor < bytes.length) {
    const first = end + 1 + readValue();
    end = first + readValue();
    pairs.push(first, end);
  }
  return Uint32Array.from(pairs);
}

function glyphData(fontId: string): GlyphData | undefined {
  const index = mapIndices[fontId];
  const map = coverage.maps[index];
  if (!map) return;
  let result = decodedMaps.get(index);
  if (!result) {
    result = {
      ranges: decodeRanges(map.ranges),
      variants: new Map(Object.entries(map.variants).map(([selector, ranges]) => [Number(selector), decodeRanges(ranges!)])),
    };
    decodedMaps.set(index, result);
  }
  return result;
}

function contains(ranges: Uint32Array | undefined, point: number): boolean {
  if (!ranges) return false;
  let start = 0;
  let end = ranges.length / 2;
  while (start < end) {
    const index = Math.floor((start + end) / 2);
    if (point < ranges[2 * index]) end = index;
    else if (point > ranges[2 * index + 1]) start = index + 1;
    else return true;
  }
  return false;
}

function supports(data: GlyphData, glyph: string): boolean {
  if ((emojiJoin.test(glyph) && pictograph.test(glyph)) || regionalIndicator.test(glyph) || emojiModifier.test(glyph)) return false;
  let base = -1;
  for (const symbol of glyph) {
    const point = symbol.codePointAt(0)!;
    if ((point >= 0xfe00 && point <= 0xfe0f) || (point >= 0xe0100 && point <= 0xe01ef)) {
      // A text presentation request matches an ordinary outline. Other requests need an explicit variant.
      if (point !== 0xfe0e && base !== -1 && !contains(data.variants.get(point), base)) return false;
      continue;
    }
    if (noInk.test(symbol)) continue;
    if (!contains(data.ranges, point)) return false;
    base = point;
  }
  return true;
}

function coveredGlyph(font: string, glyph: string): string | undefined {
  const data = glyphData(font);
  if (!data) return;
  if (supports(data, glyph)) return glyph;
  // Canonical compositions keep the same letters while allowing a face to use its precomposed outline.
  const composed = glyph.normalize('NFC');
  if (composed !== glyph && supports(data, composed)) return composed;
}

export function fontSupportLabel(font: FontAsset, text: string): string | undefined {
  const missing = new Set(splitGraphemes(text).filter((glyph) => !coveredGlyph(font.id, glyph)));
  if (missing.size) return `缺少 ${missing.size} 个字符`;
}

export interface ArtworkGlyph {
  text: string;
  font: string | null;
}

export function resolveArtworkGlyph(glyph: string, preferred: string, japanese = false): ArtworkGlyph {
  const cjk = japanese
    ? ['noto-serif-jp-regular', 'source-han-serif-sc-light']
    : ['source-han-serif-sc-light', 'noto-serif-jp-regular'];
  const leading = kana.test(glyph) || han.test(glyph) ? cjk : ['eb-garamond-regular', ...cjk];
  for (const font of new Set([preferred, ...leading, ...fontById.keys()])) {
    const text = coveredGlyph(font, glyph);
    if (text !== undefined) return { font, text };
  }
  return { font: null, text: glyph };
}

export function hasJapaneseKana(text: string): boolean {
  return kana.test(text);
}

export function fontCSS(font: FontAsset) {
  return { fontFamily: `"${font.id}", ${systemFamily}`, fontStyle: font.style, fontWeight: font.weight };
}

export function artworkFontString(fontId: string | null, size: number): string {
  const font = fontId && fontById.get(fontId);
  return font ? `${font.style} ${font.weight} ${size}px "${font.id}"` : `400 ${size}px ${systemFamily}`;
}

const loadingFonts = new Map<string, Promise<void>>();

export function loadArtworkFont(font: FontAsset): Promise<void> {
  const pending = loadingFonts.get(font.id);
  if (pending) return pending;
  const face = new FontFace(font.id, `url(${JSON.stringify(font.path)})`, { style: font.style, weight: String(font.weight) });
  const request = face.load().then((loaded) => {
    document.fonts.add(loaded);
  }).catch(() => {
    loadingFonts.delete(font.id);
    throw new Error(`无法加载字体「${font.name}」`);
  });
  loadingFonts.set(font.id, request);
  return request;
}

export async function loadArtworkFonts(ids: Iterable<string>): Promise<void> {
  await Promise.all([...new Set(ids)].map((id) => {
    const font = fontById.get(id);
    if (!font) throw new Error(`缺少字体资源「${id}」`);
    return loadArtworkFont(font);
  }));
}
