/** pdf.js wird nur bei Bedarf geladen (Vorschau eigener PDF-Papiere). */
import type { PDFDocumentProxy } from 'pdfjs-dist';

type PdfJs = typeof import('pdfjs-dist');
let libPromise: Promise<PdfJs> | null = null;

async function pdfjs(): Promise<PdfJs> {
  if (!libPromise) {
    libPromise = (async () => {
      const lib = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJs;
      const worker = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
      lib.GlobalWorkerOptions.workerSrc = worker;
      return lib;
    })();
    libPromise.catch(() => (libPromise = null));
  }
  return libPromise;
}

const docs = new Map<string, Promise<PDFDocumentProxy>>();

/** Lädt (und cached) ein PDF-Dokument. */
export function loadPdf(cacheKey: string, bytes: ArrayBuffer): Promise<PDFDocumentProxy> {
  let p = docs.get(cacheKey);
  if (!p) {
    p = pdfjs().then((lib) =>
      // Kopie, weil pdf.js den Puffer an den Worker übergibt
      lib.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise
    );
    p.catch(() => docs.delete(cacheKey));
    docs.set(cacheKey, p);
  }
  return p;
}

/**
 * Rendert einen Ausschnitt einer PDF-Seite in einen Canvas.
 * region in mm (Ursprung oben links der angezeigten Seite).
 */
export async function renderPdfRegion(
  doc: PDFDocumentProxy,
  pageIndex: number,
  canvas: HTMLCanvasElement,
  region: { x: number; y: number; w: number; h: number },
  widthPx: number,
  heightPx: number
): Promise<void> {
  const page = await doc.getPage(pageIndex + 1);
  const pxPerMm = widthPx / region.w;
  const pxPerPt = (pxPerMm * 25.4) / 72;
  const viewport = page.getViewport({
    scale: pxPerPt,
    offsetX: -region.x * pxPerMm,
    offsetY: -region.y * pxPerMm,
  });
  canvas.width = Math.round(widthPx);
  canvas.height = Math.round(heightPx);
  await page.render({ canvas, viewport, background: 'rgb(255,255,255)' }).promise;
}

export async function pdfPageCount(doc: PDFDocumentProxy): Promise<number> {
  return doc.numPages;
}
