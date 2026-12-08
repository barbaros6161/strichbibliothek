/** Seiten-Geometrie (mm) aus dem Satz-Ergebnis und Zeichnen auf Canvas. */
import type { PageLayout } from '../layout/typeset';
import { apply } from '../layout/mat';
import { drawGeom, emptyGeom, strokeGeometry, type PenParams, type StrokeGeom } from './strokes';
import type { PenSettings } from '../core/types';

export interface PageGeom {
  geom: StrokeGeom;
  /** Platzhalter für fehlende Zeichen: Viereck-Ecken in mm */
  missing: { ch: string; pts: [number, number][] }[];
}

export function penParamsMm(pen: PenSettings, pRef: number): PenParams {
  return { width: Math.max(0.05, pen.widthMm), pressure: pen.pressure, pRef, tol: 0.012 };
}

export function pageGeometry(page: PageLayout, pen: PenParams): PageGeom {
  const geom = emptyGeom();
  const missing: PageGeom['missing'] = [];
  const buf: number[] = [];
  for (const it of page.items) {
    const m = it.m;
    if (it.missing) {
      missing.push({
        ch: it.missing,
        pts: [apply(m, 0, 0), apply(m, it.w, 0), apply(m, it.w, 1), apply(m, 0, 1)],
      });
      continue;
    }
    for (const s of it.strokes) {
      buf.length = 0;
      for (let i = 0; i + 2 < s.length; i += 4) {
        const x = s[i], y = s[i + 1];
        buf.push(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5], s[i + 2]);
      }
      strokeGeometry(buf, pen, geom);
    }
  }
  return { geom, missing };
}

/** Zeichnet die Tinte einer Seite; ctx muss bereits auf mm skaliert sein. */
export function drawInk(ctx: CanvasRenderingContext2D, pg: PageGeom, color: string, showMissing: boolean): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  drawGeom(ctx, pg.geom);
  if (showMissing && pg.missing.length) {
    ctx.save();
    ctx.strokeStyle = '#d0342c';
    ctx.fillStyle = 'rgba(208, 52, 44, 0.12)';
    ctx.lineWidth = 0.18;
    ctx.setLineDash([0.6, 0.5]);
    for (const mi of pg.missing) {
      ctx.beginPath();
      mi.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}
