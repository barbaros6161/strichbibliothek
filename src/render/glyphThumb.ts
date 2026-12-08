/** Kleine Vorschaubilder einzelner Aufnahmen (Galerie, Varianten-Leiste). */
import type { Glyph } from '../core/types';
import { drawGeom, emptyGeom, strokeGeometry } from './strokes';

export function drawGlyphThumb(
  canvas: HTMLCanvasElement,
  g: Glyph,
  cssH: number,
  opts: { color?: string; guides?: boolean; minW?: number; pRef?: number } = {}
): void {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const top = 1.45, bottom = -0.7;
  const unit = cssH / (top - bottom);
  const padX = 0.18;
  const wUnits = Math.max(opts.minW ?? 0.8, g.advance + padX * 2);
  const cssW = Math.ceil(wUnits * unit);
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  canvas.style.width = cssW + 'px';
  canvas.style.height = cssH + 'px';
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  const ox = (wUnits - g.advance) / 2;
  const X = (x: number) => (x + ox) * unit;
  const Y = (y: number) => (top - y) * unit;
  if (opts.guides !== false) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(31, 59, 99, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, Y(0));
    ctx.lineTo(cssW, Y(0));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(31, 59, 99, 0.15)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, Y(1));
    ctx.lineTo(cssW, Y(1));
    ctx.stroke();
    // Laufweite
    ctx.strokeStyle = 'rgba(200, 120, 40, 0.45)';
    ctx.beginPath();
    ctx.moveTo(X(g.advance), Y(1.25));
    ctx.lineTo(X(g.advance), Y(-0.5));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const geom = emptyGeom();
  const pen = { width: Math.max(1.2, unit * 0.055), pressure: 0.5, pRef: opts.pRef ?? 0.5, tol: 0.25 };
  const buf: number[] = [];
  for (const s of g.strokes) {
    buf.length = 0;
    for (let i = 0; i + 2 < s.length; i += 4) buf.push(X(s[i]), Y(s[i + 1]), s[i + 2]);
    strokeGeometry(buf, pen, geom);
  }
  ctx.strokeStyle = ctx.fillStyle = opts.color ?? '#1d2433';
  drawGeom(ctx, geom);
}
