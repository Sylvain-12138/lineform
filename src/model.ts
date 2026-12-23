import type { ImageSource, ImageTreatment } from './images';

export type Ratio = '1:1' | '4:5' | '3:4' | '9:16' | '16:9';
export type TemplateId = 'typographic-poster' | 'tear-off-calendar' | 'month-index' | 'vertical-day-slip' | 'book-page-sidebar';
export type ColorRole = 'background' | 'text' | 'emphasis';
export type Ink = { role: ColorRole } | { hex: string };
export type CalendarState = { date: string; edge: 'left' | 'right' };
export type LineVariant = 'straight' | 'graduated' | 'end-bar' | 'dashed';
export type LineWeight = 'fine' | 'regular' | 'heavy';
export type Protection = 'background' | 'watermark';
export type SurroundStyle = 'solid' | 'dots' | 'grid' | 'major';
export type ColorChannel = 'ink' | 'fill';
export interface ColorGroup {
  id: string;
  name: string;
  ink: Ink;
  members: { id: string; channel: ColorChannel }[];
}

export const dimensions: Record<Ratio, [number, number]> = {
  '1:1': [1080, 1080], '4:5': [1080, 1350], '3:4': [1080, 1440],
  '9:16': [1080, 1920], '16:9': [1920, 1080],
};
export const ratios = Object.keys(dimensions) as Ratio[];
export const colorRoles: ColorRole[] = ['background', 'text', 'emphasis'];
export const lineNames: Record<LineVariant, string> = { straight: '直线', graduated: '刻度线', 'end-bar': '端点线', dashed: '虚线' };
export const lineWeightNames: Record<LineWeight, string> = { fine: '细', regular: '标准', heavy: '粗' };

export interface Geometry {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
}

export interface SceneBase extends Geometry {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  decorative?: boolean;
  protection?: Protection;
  authored?: TemplateId;
  contrastWith?: string;
}

export interface TextStyle {
  font: string;
  size: number;
  tracking: number;
  color: Ink;
}

export interface TextObject extends SceneBase {
  kind: 'text';
  text: string;
  style: TextStyle;
  lineHeight: number;
  align: 'left' | 'center' | 'right';
  vertical: 'top' | 'middle' | 'bottom';
  minSize: number;
  autoFit: boolean;
  writingMode: 'horizontal' | 'vertical';
  binding?: { kind: 'quote'; partId: string } | { kind: 'title' };
  baselineAnchor?: number;
  dateBinding?: boolean;
}

export interface RectObject extends SceneBase {
  kind: 'rect';
  fill: Ink;
  radius: number;
}

export type CalendarInks = { foreground: Ink; accent: Ink; ground: Ink };

export interface ComponentObject extends SceneBase {
  kind: 'component';
  scale: number;
  children: SceneObject[];
  colorGroups: ColorGroup[];
}

export interface LineObject extends SceneBase {
  kind: 'line';
  variant: LineVariant;
  weight: LineWeight;
  color: Ink;
  intervals?: number;
  intervalLength?: number;
  fixedCount?: boolean;
  strokeWidth?: number;
  dash?: [number, number];
}

export interface AssetObject extends SceneBase {
  kind: 'image';
  assetId: string;
  source: ImageSource;
  treatment: ImageTreatment;
}

export type SceneObject = TextObject | RectObject | ComponentObject | LineObject | AssetObject;

export interface FontAsset {
  id: string;
  name: string;
  face: string;
  path: string;
  source: string;
  creator: string;
  license: string;
  licensePath: string;
  attribution: string;
  weight: number;
  style: 'normal' | 'italic';
}

export interface CopyData {
  quote: string;
  title: string;
}

export interface Project {
  version: 4;
  templateId: TemplateId;
  ratio: Ratio;
  palette: string;
  calendar?: CalendarState;
  copy: CopyData;
  quoteOrder: string[];
  quoteSeparators?: Record<string, { before: string; after: string }>;
  width: number;
  height: number;
  objects: SceneObject[];
  ratioEdits: Partial<Record<Ratio, Record<string, Geometry & { scale?: number; source?: ImageSource }>>>;
  textOverrides?: Record<string, string[]>;
}

export const emptyCopy: CopyData = { quote: '', title: '' };

export function geometry(object: Geometry): Geometry {
  return { x: object.x, y: object.y, w: object.w, h: object.h, rotation: object.rotation };
}

export function localDate() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-');
}

export function permissions(object: SceneObject) {
  const ordinary = !object.protection;
  const transform = (ordinary && !object.locked) || object.protection === 'watermark';
  return {
    canvasSelect: (ordinary && !object.locked) || object.protection === 'watermark',
    move: transform,
    resize: transform,
    rotate: ordinary && !object.locked,
    group: ordinary && !object.locked,
    edit: ordinary && !object.locked,
    reorder: ordinary && !object.locked,
    visibility: ordinary,
    lock: ordinary,
    duplicate: ordinary && !object.locked,
    delete: ordinary && !object.locked,
    recolor: object.protection === 'background' || object.protection === 'watermark' || ordinary && !object.locked,
    split: ordinary && !object.locked && object.kind === 'text' && object.binding?.kind !== 'title',
  };
}
