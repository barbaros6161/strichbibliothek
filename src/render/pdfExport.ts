/** PDF-Export mit pdf-lib: Papier als Hintergrund, Handschrift als Vektor-Pfade. */
import type { PaperTemplate, PenSettings } from '../core/types';
import { generatedPaperLines } from '../paper/paperRender';
import type { PageGeom } from './pageRender';

const PT_PER_MM = 72 / 25.4;

function num(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const v = parseInt(h, 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

/** Content-Stream-Operatoren für die Tinte einer Seite */
function inkOperators(pg: PageGeom, pageHeightPt: number, color: [number, number, number]): string {
  const X = (x: number) => num(x * PT_PER_MM);
  const Y = (y: number) => num(pageHeightPt - y * PT_PER_MM);
  const rgb = color.map((v) => num(v)).join(' ');
  const out: string[] = ['q', `${rgb} RG`, `${rgb} rg`, '1 J', '1 j'];
  let lastW = -1;
  for (const c of pg.geom.chunks) {
    const w = Math.round(c.w * PT_PER_MM * 1000) / 1000;
    if (w !== lastW) {
      out.push(`${w} w`);
      lastW = w;
    }
    const d = c.d;
    let s = `${X(d[0])} ${Y(d[1])} m`;
    for (let i = 2; i < d.length; i += 6) {
      s += `\n${X(d[i])} ${Y(d[i + 1])} ${X(d[i + 2])} ${Y(d[i + 3])} ${X(d[i + 4])} ${Y(d[i + 5])} c`;
    }
    out.push(s + ' S');
  }
  // Punkte als gefüllte Kreise (4 Bézier-Bögen)
  const K = 0.5523;
  for (const p of pg.geom.dots) {
    const cx = p.x, cy = p.y, r = p.r;
    const kr = K * r;
    out.push(
      `${X(cx + r)} ${Y(cy)} m ` +
        `${X(cx + r)} ${Y(cy + kr)} ${X(cx + kr)} ${Y(cy + r)} ${X(cx)} ${Y(cy + r)} c ` +
        `${X(cx - kr)} ${Y(cy + r)} ${X(cx - r)} ${Y(cy + kr)} ${X(cx - r)} ${Y(cy)} c ` +
        `${X(cx - r)} ${Y(cy - kr)} ${X(cx - kr)} ${Y(cy - r)} ${X(cx)} ${Y(cy - r)} c ` +
        `${X(cx + kr)} ${Y(cy - r)} ${X(cx + r)} ${Y(cy - kr)} ${X(cx + r)} ${Y(cy)} c f`
    );
  }
  out.push('Q');
  return out.join('\n');
}

function paperOperators(paper: PaperTemplate, pageHeightPt: number): string {
  const lines = generatedPaperLines(paper);
  if (!lines.length) return '';
  const out: string[] = ['q', '0 J'];
  let last = '';
  for (const l of lines) {
    const style = `${l.color.map(num).join(' ')} RG ${num(l.width * PT_PER_MM)} w`;
    if (style !== last) {
      out.push(style);
      last = style;
    }
    out.push(
      `${num(l.x1 * PT_PER_MM)} ${num(pageHeightPt - l.y1 * PT_PER_MM)} m ${num(l.x2 * PT_PER_MM)} ${num(pageHeightPt - l.y2 * PT_PER_MM)} l S`
    );
  }
  out.push('Q');
  return out.join('\n');
}

export async function buildPdf(pages: PageGeom[], paper: PaperTemplate, pen: PenSettings, title: string): Promise<Uint8Array> {
  const { PDFDocument, degrees } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setCreator('Strichbibliothek');
  doc.setProducer('Strichbibliothek (pdf-lib)');
  const wPt = paper.widthMm * PT_PER_MM;
  const hPt = paper.heightMm * PT_PER_MM;

  // Hintergrund vorbereiten
  type Bg = (page: import('pdf-lib').PDFPage) => void;
  let drawBg: Bg = () => {};
  if (paper.source === 'pdf' && paper.file) {
    const src = await PDFDocument.load(paper.file, { ignoreEncryption: true });
    const srcPage = src.getPage(Math.min(paper.pdfPage ?? 0, src.getPageCount() - 1));
    const cb = srcPage.getCropBox();
    const emb = await doc.embedPage(srcPage, {
      left: cb.x,
      bottom: cb.y,
      right: cb.x + cb.width,
      top: cb.y + cb.height,
    });
    const rot = ((srcPage.getRotation().angle % 360) + 360) % 360;
    drawBg = (page) => {
      // Gedrehte Quellseiten so einsetzen, wie ein PDF-Viewer sie anzeigt
      if (rot === 90) page.drawPage(emb, { x: 0, y: hPt, width: cb.width, height: cb.height, rotate: degrees(-90) });
      else if (rot === 180) page.drawPage(emb, { x: wPt, y: hPt, width: cb.width, height: cb.height, rotate: degrees(180) });
      else if (rot === 270) page.drawPage(emb, { x: wPt, y: 0, width: cb.width, height: cb.height, rotate: degrees(90) });
      else page.drawPage(emb, { x: 0, y: 0, width: wPt, height: hPt });
    };
  } else if (paper.source === 'image' && paper.file) {
    const img = paper.mime === 'image/jpeg' ? await doc.embedJpg(paper.file) : await doc.embedPng(paper.file);
    drawBg = (page) => page.drawImage(img, { x: 0, y: 0, width: wPt, height: hPt });
  }
  const paperOps = paperOperators(paper, hPt);
  const color = hexToRgb(pen.color);

  for (const pg of pages) {
    const page = doc.addPage([wPt, hPt]);
    drawBg(page);
    const content = (paperOps ? paperOps + '\n' : '') + inkOperators(pg, hPt, color);
    const stream = doc.context.flateStream(content);
    page.node.addContentStream(doc.context.register(stream));
  }
  return doc.save();
}
