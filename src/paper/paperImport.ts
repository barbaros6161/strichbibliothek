/** Eigenes Papier einlesen (PDF/PNG/JPG) und Linien automatisch erkennen. */
import { uid } from '../core/store';
import type { PaperCalibration, PaperTemplate } from '../core/types';
import { decodeImage, readImageDpi } from './imageInfo';
import { forgetPaperBitmap, makePdfPreview, paperBitmap } from './paperRender';

const MM_PER_PT = 25.4 / 72;

export function guessMime(file: File): string {
  if (file.type) return file.type;
  const n = file.name.toLowerCase();
  if (n.endsWith('.pdf')) return 'application/pdf';
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg';
  return '';
}

function defaultCalib(w: number, h: number): PaperCalibration {
  return {
    top: Math.round(h * 0.05),
    bottom: Math.round(h * 0.04),
    left: Math.round(w * 0.07),
    right: Math.round(w * 0.06),
    firstLine: Math.round(h * 0.08),
    lineSpacing: 8,
    linesPerRow: 1,
  };
}

/** Größe einer PDF-Seite in mm, so wie ein Viewer sie anzeigt (CropBox + Drehung) */
export async function pdfPageSize(bytes: ArrayBuffer, pageIndex: number): Promise<{ w: number; h: number; pages: number }> {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = doc.getPageCount();
  const page = doc.getPage(Math.min(pageIndex, pages - 1));
  const cb = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  return {
    w: (swap ? cb.height : cb.width) * MM_PER_PT,
    h: (swap ? cb.width : cb.height) * MM_PER_PT,
    pages,
  };
}

export async function importPaperFile(file: File): Promise<PaperTemplate> {
  const mime = guessMime(file);
  const bytes = await file.arrayBuffer();
  const name = file.name.replace(/\.[^.]+$/, '') || 'Eigenes Papier';
  if (mime === 'application/pdf') {
    const size = await pdfPageSize(bytes, 0);
    const tpl: PaperTemplate = {
      id: uid(),
      name,
      source: 'pdf',
      widthMm: round2(size.w),
      heightMm: round2(size.h),
      file: bytes,
      mime,
      pdfPage: 0,
      pdfPages: size.pages,
      calib: defaultCalib(size.w, size.h),
      created: Date.now(),
    };
    tpl.preview = await makePdfPreview(tpl);
    await autoDetect(tpl);
    return tpl;
  }
  if (mime === 'image/png' || mime === 'image/jpeg') {
    const bmp = await decodeImage(bytes, mime);
    const wPx = bmp.width, hPx = bmp.height;
    if ('close' in bmp) bmp.close();
    const dpi = readImageDpi(bytes, mime);
    // ohne DPI-Angabe: Breite wie A4 annehmen (im Editor änderbar)
    const wMm = dpi && dpi >= 50 && dpi <= 1200 ? (wPx / dpi) * 25.4 : 210;
    const hMm = (wMm * hPx) / wPx;
    const tpl: PaperTemplate = {
      id: uid(),
      name,
      source: 'image',
      widthMm: round2(wMm),
      heightMm: round2(hMm),
      file: bytes,
      mime,
      calib: defaultCalib(wMm, hMm),
      created: Date.now(),
    };
    await autoDetect(tpl);
    return tpl;
  }
  throw new Error('Bitte eine PDF-, PNG- oder JPG-Datei wählen.');
}

/** PDF-Seite wechseln: Größe und Vorschau neu bestimmen */
export async function setPdfPage(tpl: PaperTemplate, pageIndex: number): Promise<void> {
  if (!tpl.file) return;
  const size = await pdfPageSize(tpl.file, pageIndex);
  tpl.pdfPage = pageIndex;
  tpl.widthMm = round2(size.w);
  tpl.heightMm = round2(size.h);
  tpl.preview = undefined;
  forgetPaperBitmap(tpl.id);
  tpl.preview = await makePdfPreview(tpl);
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Erkennt waagerechte Papierlinien im Vorschaubild und setzt erste Linie,
 * Zeilenabstand und Ränder oben/unten. Gibt false zurück, wenn nichts Regelmäßiges gefunden wurde.
 */
export async function autoDetect(tpl: PaperTemplate): Promise<boolean> {
  const bmp = await paperBitmap(tpl).catch(() => null);
  if (!bmp) return false;
  const W = 1400;
  const H = Math.round((W * bmp.height) / bmp.width);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(bmp, 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H).data;
  canvas.width = canvas.height = 0;
  // Dunkelheit je Zeile im mittleren Bereich
  const x0 = Math.round(W * 0.25), x1 = Math.round(W * 0.75);
  const dark = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    let s = 0;
    for (let x = x0; x < x1; x++) {
      const o = (y * W + x) * 4;
      s += 255 - (0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]);
    }
    dark[y] = s / (x1 - x0);
  }
  const sorted = Array.from(dark).sort((a, b) => a - b);
  const median = sorted[Math.floor(H / 2)];
  // 97. Perzentil statt Maximum: dunkle Kopfzeilen/Titel verfälschen sonst die Schwelle
  let top = sorted[Math.floor(H * 0.97)];
  if (top - median < 4) top = sorted[H - 1];
  if (top - median < 2) return false;
  const thr = median + Math.max(1.5, (top - median) * 0.3);
  const centers: number[] = [];
  for (let y = 0; y < H; y++) {
    if (dark[y] <= thr) continue;
    let s = 0, ws = 0;
    while (y < H && dark[y] > thr) {
      const w = dark[y] - median;
      s += y * w;
      ws += w;
      y++;
    }
    centers.push(s / ws);
  }
  if (centers.length < 4) return false;
  const diffs = centers.slice(1).map((c, i) => c - centers[i]).sort((a, b) => a - b);
  const spacing = diffs[Math.floor(diffs.length / 2)];
  if (spacing < 3) return false;
  // längste Folge regelmäßiger Abstände
  let best = { start: 0, len: 1 };
  let start = 0;
  for (let i = 1; i <= centers.length; i++) {
    const ok = i < centers.length && Math.abs(centers[i] - centers[i - 1] - spacing) < spacing * 0.18;
    if (!ok) {
      if (i - start > best.len) best = { start, len: i - start };
      start = i;
    }
  }
  if (best.len < 4) return false;
  const first = centers[best.start];
  const last = centers[best.start + best.len - 1];
  const mmPerPx = tpl.heightMm / H;
  const sp = ((last - first) / (best.len - 1)) * mmPerPx;
  const firstMm = first * mmPerPx;
  const lastMm = last * mmPerPx;
  const c = tpl.calib;
  c.firstLine = round2(firstMm);
  c.lineSpacing = Math.round(sp * 1000) / 1000;
  c.top = round2(Math.max(0, firstMm - sp * 0.5));
  c.bottom = round2(Math.max(0, tpl.heightMm - lastMm - sp * 0.4));
  // Bei engem Karo (≤ 6 mm) standardmäßig jede Linie beschreiben
  c.linesPerRow = 1;
  return true;
}
