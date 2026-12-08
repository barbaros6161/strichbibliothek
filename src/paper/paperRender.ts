/** Darstellung von Papiervorlagen auf dem Canvas. */
import type { PaperTemplate } from '../core/types';
import { decodeImage } from './imageInfo';
import { loadPdf, renderPdfRegion } from './pdfjs';

export interface PaperLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** RGB 0..1 */
  color: [number, number, number];
  /** Linienbreite in mm */
  width: number;
}

/** Linien der eingebauten (generierten) Papiere in mm */
export function generatedPaperLines(p: PaperTemplate): PaperLine[] {
  const out: PaperLine[] = [];
  const W = p.widthMm, H = p.heightMm, c = p.calib;
  const sp = Math.max(1, c.lineSpacing);
  if (p.source === 'grid') {
    const color: [number, number, number] = [0.74, 0.8, 0.87];
    const y0 = c.firstLine - Math.floor(c.firstLine / sp) * sp;
    for (let y = y0; y <= H; y += sp) out.push({ x1: 0, y1: y, x2: W, y2: y, color, width: 0.12 });
    const x0 = c.left - Math.floor(c.left / sp) * sp;
    for (let x = x0; x <= W; x += sp) out.push({ x1: x, y1: 0, x2: x, y2: H, color, width: 0.12 });
  } else if (p.source === 'lines') {
    const color: [number, number, number] = [0.68, 0.76, 0.86];
    for (let y = c.firstLine; y <= H - c.bottom + 0.01; y += sp) out.push({ x1: 0, y1: y, x2: W, y2: y, color, width: 0.18 });
  }
  return out;
}

const bitmaps = new Map<string, Promise<ImageBitmap | HTMLImageElement | null>>();

/** Erzeugt die Raster-Vorschau einer PDF-Vorlage (PNG, ca. 1600 px breit). */
export async function makePdfPreview(p: PaperTemplate): Promise<ArrayBuffer> {
  if (!p.file) throw new Error('Keine PDF-Datei');
  const doc = await loadPdf(p.id, p.file);
  const canvas = document.createElement('canvas');
  const wPx = 1600;
  const hPx = Math.round((wPx * p.heightMm) / p.widthMm);
  await renderPdfRegion(doc, p.pdfPage ?? 0, canvas, { x: 0, y: 0, w: p.widthMm, h: p.heightMm }, wPx, hPx);
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob fehlgeschlagen'))), 'image/png'));
  canvas.width = canvas.height = 0;
  return blob.arrayBuffer();
}

/**
 * Hintergrundbild einer Vorlage (Bild oder PDF-Vorschau). Fehlt die PDF-Vorschau
 * (z. B. nach einem Import), wird sie erzeugt und über onPreview gespeichert.
 */
export function paperBitmap(
  p: PaperTemplate,
  onPreview?: (buf: ArrayBuffer) => void
): Promise<ImageBitmap | HTMLImageElement | null> {
  if (p.source !== 'pdf' && p.source !== 'image') return Promise.resolve(null);
  let b = bitmaps.get(p.id);
  if (!b) {
    b = (async () => {
      if (p.source === 'image' && p.file) return decodeImage(p.file, p.mime ?? 'image/png');
      if (p.source === 'pdf') {
        let prev = p.preview;
        if (!prev) {
          prev = await makePdfPreview(p);
          onPreview?.(prev);
        }
        return decodeImage(prev, 'image/png');
      }
      return null;
    })();
    b.catch(() => bitmaps.delete(p.id));
    bitmaps.set(p.id, b);
  }
  return b;
}

export function forgetPaperBitmap(id: string): void {
  bitmaps.delete(id);
}

/** Zeichnet das Papier vollflächig (Canvas-Koordinaten: px, Skalierung pxPerMm). */
export async function drawPaper(
  ctx: CanvasRenderingContext2D,
  p: PaperTemplate,
  pxPerMm: number,
  onPreview?: (buf: ArrayBuffer) => void
): Promise<void> {
  const W = p.widthMm * pxPerMm, H = p.heightMm * pxPerMm;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  if (p.source === 'pdf' || p.source === 'image') {
    try {
      const bmp = await paperBitmap(p, onPreview);
      if (bmp) ctx.drawImage(bmp, 0, 0, W, H);
    } catch (e) {
      console.warn('Papier konnte nicht gezeichnet werden', e);
    }
    return;
  }
  drawPaperLines(ctx, generatedPaperLines(p), pxPerMm, 0, 0);
}

export function drawPaperLines(ctx: CanvasRenderingContext2D, lines: PaperLine[], pxPerMm: number, ox: number, oy: number): void {
  for (const l of lines) {
    ctx.strokeStyle = `rgb(${l.color.map((v) => Math.round(v * 255)).join(',')})`;
    ctx.lineWidth = Math.max(0.6, l.width * pxPerMm);
    ctx.beginPath();
    ctx.moveTo((l.x1 - ox) * pxPerMm, (l.y1 - oy) * pxPerMm);
    ctx.lineTo((l.x2 - ox) * pxPerMm, (l.y2 - oy) * pxPerMm);
    ctx.stroke();
  }
}

/**
 * Zeichnet einen Ausschnitt (mm) des Papiers in hoher Auflösung – für die Lupe.
 */
export async function drawPaperRegion(
  canvas: HTMLCanvasElement,
  p: PaperTemplate,
  region: { x: number; y: number; w: number; h: number }
): Promise<void> {
  const ctx = canvas.getContext('2d')!;
  const pxPerMm = canvas.width / region.w;
  if (p.source === 'pdf' && p.file) {
    const doc = await loadPdf(p.id, p.file);
    const tmp = document.createElement('canvas');
    await renderPdfRegion(doc, p.pdfPage ?? 0, tmp, region, canvas.width, canvas.height);
    ctx.drawImage(tmp, 0, 0);
    tmp.width = tmp.height = 0;
    return;
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (p.source === 'image') {
    const bmp = await paperBitmap(p);
    if (bmp) {
      const sx = bmp.width / p.widthMm, sy = bmp.height / p.heightMm;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, region.x * sx, region.y * sy, region.w * sx, region.h * sy, 0, 0, canvas.width, canvas.height);
    }
    return;
  }
  drawPaperLines(ctx, generatedPaperLines(p), pxPerMm, region.x, region.y);
}
