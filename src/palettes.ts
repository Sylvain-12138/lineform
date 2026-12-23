import type { ColorRole, Ink } from './model';

export const paletteFamilies = [
  { id: 'neutral', name: '中性' },
  { id: 'red', name: '红色' },
  { id: 'blue', name: '蓝色' },
  { id: 'green', name: '绿色' },
] as const;

export interface Palette extends Record<ColorRole, string> {
  id: string;
  name: string;
  family: typeof paletteFamilies[number]['id'];
}

export const palettes: readonly Palette[] = [
  { id: 'ink', name: '墨色', family: 'neutral', background: '#1B1A19', text: '#F0EEE7', emphasis: '#F0EEE7' },
  { id: 'paper', name: '纸色', family: 'neutral', background: '#F0EEE7', text: '#343B38', emphasis: '#343B38' },
  { id: 'deep-wine', name: '深酒红 / 浅玫瑰', family: 'red', background: '#311C23', text: '#F2F0EB', emphasis: '#D7A0A6' },
  { id: 'charcoal-vermilion', name: '炭黑 / 朱红', family: 'red', background: '#202224', text: '#F1E2BC', emphasis: '#D47870' },
  { id: 'muted-vermilion', name: '柔朱红 / 象牙白', family: 'red', background: '#985855', text: '#F4F1E8', emphasis: '#F4F1E8' },
  { id: 'deep-indigo', name: '深靛蓝 / 长春花蓝', family: 'blue', background: '#0B1037', text: '#F2F0EB', emphasis: '#7893FF' },
  { id: 'charcoal-blue', name: '炭黑 / 亮蓝', family: 'blue', background: '#202224', text: '#F1E2BC', emphasis: '#5A90D8' },
  { id: 'muted-blue', name: '柔蓝 / 象牙白', family: 'blue', background: '#496CB6', text: '#F4F1E8', emphasis: '#F4F1E8' },
  { id: 'deep-emerald', name: '深翡翠绿 / 浅玉绿', family: 'green', background: '#17372F', text: '#F2F0EB', emphasis: '#97C4AD' },
  { id: 'charcoal-jade', name: '炭黑 / 玉绿', family: 'green', background: '#202224', text: '#F1E2BC', emphasis: '#69B294' },
  { id: 'muted-emerald', name: '柔翡翠绿 / 象牙白', family: 'green', background: '#487765', text: '#F4F1E8', emphasis: '#F4F1E8' },
];

export const defaultPalette = 'paper';
export const roleNames: Record<ColorRole, string> = { background: '背景', text: '正文', emphasis: '强调' };
export const colorRoles = Object.keys(roleNames) as ColorRole[];
export const roleInk = (role: ColorRole): Ink => ({ role });

export function paletteFor(id: string): Palette {
  return palettes.find((palette) => palette.id === id) ?? palettes[1];
}

export function inkValue(ink: Ink, palette: Record<ColorRole, string>): string {
  return 'role' in ink ? palette[ink.role] : ink.hex;
}

export function luminance(hex: string): number {
  const rgb = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

export function contrast(first: string, second: string): number {
  const a = luminance(first) + 0.05;
  const b = luminance(second) + 0.05;
  return Math.max(a / b, b / a);
}
