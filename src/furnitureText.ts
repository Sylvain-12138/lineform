import { artworkFontString } from './fonts';

type Align = 'left' | 'center' | 'right';

interface TextMeasure {
  left: number;
  right: number;
  ascent: number;
  descent: number;
}

function measure(ctx: CanvasRenderingContext2D, value: string, font: string, size: number, tracking: number): TextMeasure {
  ctx.font = artworkFontString(font, size);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${tracking}px`;
  const metrics = ctx.measureText(value);
  return {
    left: metrics.actualBoundingBoxLeft,
    right: metrics.actualBoundingBoxRight,
    ascent: metrics.actualBoundingBoxAscent,
    descent: metrics.actualBoundingBoxDescent,
  };
}

function drawMeasured(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, metrics: TextMeasure, align: Align,
  color: string, outline?: { color: string; width: number }) {
  const width = metrics.left + metrics.right;
  const anchor = x + metrics.left - (align === 'right' ? width : align === 'center' ? width / 2 : 0);
  if (outline) {
    ctx.strokeStyle = outline.color;
    ctx.lineWidth = outline.width;
    ctx.lineJoin = 'round';
    ctx.strokeText(value, anchor, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(value, anchor, y);
  const pad = (outline?.width ?? 0) / 2;
  return { left: anchor - metrics.left - pad, right: anchor + metrics.right + pad,
    top: y - metrics.ascent - pad, bottom: y + metrics.descent + pad };
}

export function baselineLabel(ctx: CanvasRenderingContext2D, value: string, font: string, size: number,
  x: number, baseline: number, maxWidth: number, color: string, align: Align = 'left', tracking = 0,
  outline?: { color: string; width: number }) {
  ctx.save();
  const transform = ctx.getTransform();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  let bounds = measure(ctx, value, font, size, tracking);
  const width = bounds.left + bounds.right;
  if (width > maxWidth) {
    const scale = maxWidth / width;
    bounds = measure(ctx, value, font, size * scale, tracking * scale);
  }
  ctx.setTransform(transform);
  const ink = drawMeasured(ctx, value, x, baseline, bounds, align, color, outline);
  ctx.restore();
  return ink;
}
